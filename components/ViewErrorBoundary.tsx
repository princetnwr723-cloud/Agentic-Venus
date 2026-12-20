"use client";

// A view that crashes must never leave a black, empty page. This catches the
// crash and shows a clear English reason with a way back.
import { Component, type ReactNode } from "react";

export default class ViewErrorBoundary extends Component<
  { children: ReactNode; title?: string; onBack?: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error("view failed", error); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex min-h-[50dvh] flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-lg font-medium text-ink">{this.props.title ?? "This page could not open"}</p>
        <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">
          Something went wrong while loading it. Your chats and work are safe. Try again, or go back to chat.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => this.setState({ failed: false })}
            className="press rounded-full bg-white px-6 py-2.5 text-sm font-medium text-black hover:opacity-90">Try again</button>
          {this.props.onBack && (
            <button type="button" onClick={this.props.onBack}
              className="press rounded-full border border-line px-6 py-2.5 text-sm text-ink hover:bg-panel2">Back to chat</button>
          )}
        </div>
      </div>
    );
  }
}
