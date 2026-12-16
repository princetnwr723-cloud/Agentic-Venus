package com.agenticvenus.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;

import java.util.ArrayList;
import java.util.Locale;

/** Speaking to Venus (Android's speech recognizer, with live partial words) and Venus answering aloud. */
final class VenusDiveVoice {
    interface Cb { void onPartial(String text); void onFinal(String text); void onError(String why); }

    private final Context ctx;
    private final Handler main = new Handler(Looper.getMainLooper());
    private SpeechRecognizer sr;
    private TextToSpeech tts;
    private volatile boolean ttsReady = false;

    VenusDiveVoice(Context ctx) {
        this.ctx = ctx;
        main.post(new Runnable() { @Override public void run() {
            tts = new TextToSpeech(VenusDiveVoice.this.ctx, new TextToSpeech.OnInitListener() {
                @Override public void onInit(int status) { ttsReady = status == TextToSpeech.SUCCESS; }
            });
        } });
    }

    static boolean micGranted(Context c) {
        return Build.VERSION.SDK_INT < 23 || c.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    void listen(final String lang, final Cb cb) {
        main.post(new Runnable() { @Override public void run() {
            if (!micGranted(ctx)) { cb.onError("Mic is off. Open Venus > Dive and allow the microphone."); return; }
            if (!SpeechRecognizer.isRecognitionAvailable(ctx)) { cb.onError("This phone has no speech recognition service."); return; }
            destroyRecognizer();
            sr = SpeechRecognizer.createSpeechRecognizer(ctx);
            sr.setRecognitionListener(new RecognitionListener() {
                private String text(Bundle b) {
                    ArrayList<String> l = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                    return l == null || l.isEmpty() ? "" : l.get(0);
                }
                @Override public void onPartialResults(Bundle b) { String t = text(b); if (!t.isEmpty()) cb.onPartial(t); }
                @Override public void onResults(Bundle b) { String t = text(b); destroyRecognizer(); if (t.isEmpty()) cb.onError("I did not hear anything."); else cb.onFinal(t); }
                @Override public void onError(int code) {
                    destroyRecognizer();
                    if (code == SpeechRecognizer.ERROR_NO_MATCH || code == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) cb.onError("I did not hear anything.");
                    else if (code == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) cb.onError("Android blocked the mic while another app is open. Open Venus Dive to talk, or type your task there.");
                    else cb.onError("Speech error " + code + ".");
                }
                @Override public void onReadyForSpeech(Bundle b) { }
                @Override public void onBeginningOfSpeech() { }
                @Override public void onRmsChanged(float v) { }
                @Override public void onBufferReceived(byte[] bytes) { }
                @Override public void onEndOfSpeech() { }
                @Override public void onEvent(int i, Bundle b) { }
            });
            Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang == null || lang.isEmpty() ? "en-IN" : lang);
            i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            // end quickly after the last word: this is what makes it feel live
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 800L);
            i.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 600L);
            try { sr.startListening(i); } catch (Exception e) { destroyRecognizer(); cb.onError("Could not start the microphone."); }
        } });
    }

    private void destroyRecognizer() {
        if (sr != null) { try { sr.destroy(); } catch (Exception ignored) { } sr = null; }
    }

    void cancel() {
        main.post(new Runnable() { @Override public void run() {
            if (sr != null) { try { sr.cancel(); } catch (Exception ignored) { } }
            destroyRecognizer();
            if (tts != null && ttsReady) { try { tts.stop(); } catch (Exception ignored) { } }
        } });
    }

    void speak(final String text, final String lang) {
        if (text == null || text.isEmpty()) return;
        main.post(new Runnable() { @Override public void run() {
            if (tts == null || !ttsReady) return;
            try {
                if (lang != null && !lang.isEmpty()) tts.setLanguage(Locale.forLanguageTag(lang));
                tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "venus-dive");
            } catch (Exception ignored) { }
        } });
    }

    void destroy() {
        main.post(new Runnable() { @Override public void run() {
            destroyRecognizer();
            if (tts != null) { try { tts.shutdown(); } catch (Exception ignored) { } tts = null; }
        } });
    }
}
