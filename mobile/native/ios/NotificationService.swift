//
//  NotificationService.swift
//  AgenticVenus — Notification Service Extension (template, see README.md)
//
//  Goal: a push from a coworker ("Inbox Manager") should look like a message
//  from a person — buddy avatar on the left, AgenticVenus app icon as the
//  small badge — not a plain system alert.
//
//  How it works:
//    1. The server sends the push with `mutable-content: 1` (APNs) plus data
//       fields: avatarUrl, badgeUrl, buddyName, chatId, kind, url
//       (see lib/notification-core.ts -> buildNotification().data).
//    2. This extension wakes up before the notification is shown, downloads
//       `avatarUrl` (a PNG from /api/buddy-avatar), then tries, in order:
//       a. Communication Notification (iOS 15+): donate an INSendMessageIntent
//          whose sender is the buddy with the downloaded avatar. If the app
//          has the Communication Notifications entitlement
//          (com.apple.developer.usernotifications.communication), iOS renders
//          the circular buddy avatar with the app icon badge, like Messages.
//       b. Fallback: attach the avatar as a UNNotificationAttachment. iOS
//          shows it as a thumbnail on the notification (right side / expanded
//          view). This needs no special entitlement.
//    3. Any failure (no avatarUrl, offline, bad image, missing entitlement)
//       delivers the original notification unchanged. The extension must
//       never lose a notification.
//
//  This file is a TEMPLATE. It does nothing until the Notification Service
//  Extension target is added in Xcode and signed — see README.md next to it.
//

import UserNotifications
import Intents

class NotificationService: UNNotificationServiceExtension {

    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttemptContent: UNMutableNotificationContent?
    private let lock = NSLock()
    private var delivered = false

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        bestAttemptContent = content

        let userInfo = request.content.userInfo
        guard let avatarURL = Self.avatarURL(from: userInfo) else {
            deliver(content)
            return
        }

        let buddyName = (userInfo["buddyName"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        let chatId = (userInfo["chatId"] as? String) ?? "agenticvenus"

        // The extension gets ~30s total; keep the download well inside that.
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 15
        let session = URLSession(configuration: config)

        let task = session.downloadTask(with: avatarURL) { [weak self] tempURL, response, _ in
            guard let self else { return }
            defer { session.finishTasksAndInvalidate() }

            guard let tempURL,
                  let http = response as? HTTPURLResponse,
                  (200..<300).contains(http.statusCode),
                  let localURL = Self.persistDownload(
                      from: tempURL,
                      mimeType: http.mimeType,
                      sourceURL: avatarURL
                  )
            else {
                self.deliver(content)
                return
            }

            // (a) Communication Notification attempt (guarded: needs the
            //     entitlement; without it `updating(from:)` throws and we
            //     fall through to the attachment below).
            if #available(iOS 15.0, *),
               let name = buddyName, !name.isEmpty,
               let updated = Self.communicationContent(
                   from: content,
                   buddyName: name,
                   chatId: chatId,
                   avatarFileURL: localURL
               ) {
                self.deliver(updated)
                return
            }

            // (b) Attachment fallback — works without any entitlement.
            if let attachment = try? UNNotificationAttachment(
                identifier: "buddy-avatar",
                url: localURL,
                options: [UNNotificationAttachmentOptionsThumbnailHiddenKey: false]
            ) {
                content.attachments = [attachment]
            }
            self.deliver(content)
        }
        task.resume()
    }

    override func serviceExtensionTimeWillExpire() {
        // iOS is about to kill the extension: show what we have.
        if let bestAttemptContent {
            deliver(bestAttemptContent)
        }
    }

    // MARK: - Helpers

    /// Call the system handler exactly once, from any thread.
    private func deliver(_ content: UNNotificationContent) {
        lock.lock()
        defer { lock.unlock() }
        guard !delivered, let contentHandler else { return }
        delivered = true
        contentHandler(content)
    }

    /// avatarUrl from the push data payload. FCM delivers data fields flat in
    /// userInfo; also accept a couple of common spellings just in case the
    /// server payload shape changes. HTTPS only (ATS + trust).
    private static func avatarURL(from userInfo: [AnyHashable: Any]) -> URL? {
        for key in ["avatarUrl", "avatar_url", "imageUrl"] {
            if let raw = userInfo[key] as? String,
               let url = URL(string: raw),
               url.scheme?.lowercased() == "https" {
                return url
            }
        }
        return nil
    }

    /// Move the downloaded file somewhere stable with an extension iOS
    /// recognises as an image (attachments are typed by file extension).
    /// Returns nil for oversized / non-image downloads.
    private static func persistDownload(from tempURL: URL, mimeType: String?, sourceURL: URL) -> URL? {
        let ext: String
        switch mimeType?.lowercased() {
        case "image/png": ext = "png"
        case "image/jpeg": ext = "jpg"
        case "image/gif": ext = "gif"
        default:
            let pathExt = sourceURL.pathExtension.lowercased()
            ext = ["png", "jpg", "jpeg", "gif"].contains(pathExt) ? pathExt : "png"
        }

        if let size = (try? FileManager.default.attributesOfItem(atPath: tempURL.path))?[.size] as? NSNumber,
           size.intValue > 10 * 1024 * 1024 {
            return nil // attachment size limit territory; skip rather than fail
        }

        let dest = FileManager.default.temporaryDirectory
            .appendingPathComponent("buddy-avatar-\(UUID().uuidString)")
            .appendingPathExtension(ext)
        do {
            try FileManager.default.moveItem(at: tempURL, to: dest)
            return dest
        } catch {
            return nil
        }
    }

    /// Build a Communication Notification: donate an INSendMessageIntent with
    /// the buddy as sender, then let iOS re-render the notification from it.
    /// Returns nil (caller falls back to attachment) when the entitlement is
    /// missing or anything else goes wrong — this must never throw outward.
    @available(iOS 15.0, *)
    private static func communicationContent(
        from content: UNMutableNotificationContent,
        buddyName: String,
        chatId: String,
        avatarFileURL: URL
    ) -> UNNotificationContent? {
        let handle = INPersonHandle(value: chatId, type: .unknown)
        let avatar = INImage(url: avatarFileURL)
        let sender = INPerson(
            personHandle: handle,
            nameComponents: nil,
            displayName: buddyName,
            image: avatar,
            contactIdentifier: nil,
            customIdentifier: chatId
        )

        let intent = INSendMessageIntent(
            recipients: nil,
            outgoingMessageType: .outgoingMessageText,
            content: content.body,
            speakableGroupName: INSpeakableString(spokenPhrase: buddyName),
            conversationIdentifier: chatId,
            serviceName: "AgenticVenus",
            sender: sender,
            attachments: nil
        )

        // Donation is what lets iOS associate this conversation/sender with
        // the notification UI (and Focus / summary grouping). Fire-and-forget:
        // a donation error must not block delivery.
        INInteraction(intent: intent, response: nil).donate { _ in }

        do {
            // Throws when com.apple.developer.usernotifications.communication
            // is not in the app's entitlements — exactly the guard we want.
            return try content.updating(from: intent)
        } catch {
            return nil
        }
    }
}
