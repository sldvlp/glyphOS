// SPDX-License-Identifier: GPL-3.0-or-later
package com.gabrielevierti.glyphos.nativeplugin;

import android.content.Context;
import android.content.Intent;
import android.media.AudioFormat;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.google.common.util.concurrent.FutureCallback;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;
import com.google.mlkit.genai.common.FeatureStatus;
import com.google.mlkit.genai.prompt.GenerateContentRequest;
import com.google.mlkit.genai.prompt.GenerateContentResponse;
import com.google.mlkit.genai.prompt.Generation;
import com.google.mlkit.genai.prompt.TextPart;
import com.google.mlkit.genai.prompt.java.GenerativeModelFutures;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

/** The phone's own model (Gemini Nano, ML Kit) and speech recognizer (Android 13+: it takes our audio). */
final class OnDevice {
    interface Result { void ok(String text); void fail(String why); }

    private static GenerativeModelFutures model;

    private static GenerativeModelFutures model() {
        if (model == null) model = GenerativeModelFutures.from(Generation.INSTANCE.getClient());
        return model;
    }

    /** Whether the model is there (or can be downloaded: then it starts downloading). */
    static void modelStatus(Context ctx, Consumer<Boolean> done) {
        try {
            ListenableFuture<Integer> status = model().checkStatus();
            Futures.addCallback(status, new FutureCallback<Integer>() {
                @Override public void onSuccess(Integer s) {
                    done.accept(s == FeatureStatus.AVAILABLE);
                }
                @Override public void onFailure(Throwable t) { done.accept(false); }
            }, androidx.core.content.ContextCompat.getMainExecutor(ctx));
        } catch (Throwable t) {
            done.accept(false); // no AICore on this phone
        }
    }

    static void chat(String system, String prompt, Result r) {
        Executors.newSingleThreadExecutor().execute(() -> {
            try {
                String text = system + "\n\n" + prompt + "\nAssistant:";
                GenerateContentResponse response = model()
                    .generateContent(new GenerateContentRequest.Builder(new TextPart(text)).build())
                    .get();
                r.ok(response.getCandidates().get(0).getText());
            } catch (Throwable t) {
                r.fail("the phone's model: " + t.getMessage());
            }
        });
    }

    static boolean canTranscribe(Context ctx) {
        return Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isRecognitionAvailable(ctx);
    }

    /** 16 kHz mono 16-bit samples (a WAV's, past its 44-byte header) to text. */
    static void transcribe(Context ctx, byte[] wav, String language, Result r) {
        if (Build.VERSION.SDK_INT < 33) {
            r.fail("Android 13 or later is needed to recognize the glasses' audio");
            return;
        }
        new Handler(Looper.getMainLooper()).post(() -> {
            try {
                ParcelFileDescriptor[] pipe = ParcelFileDescriptor.createPipe();
                SpeechRecognizer rec = SpeechRecognizer.isOnDeviceRecognitionAvailable(ctx)
                    ? SpeechRecognizer.createOnDeviceSpeechRecognizer(ctx)
                    : SpeechRecognizer.createSpeechRecognizer(ctx);
                rec.setRecognitionListener(new RecognitionListener() {
                    private boolean done;
                    private void finish(String text, String err) {
                        if (done) return;
                        done = true;
                        rec.destroy();
                        if (err == null) r.ok(text); else r.fail(err);
                    }
                    @Override public void onResults(Bundle b) {
                        ArrayList<String> all = b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
                        finish(all != null && !all.isEmpty() ? all.get(0) : "", null);
                    }
                    @Override public void onError(int e) {
                        // Nothing heard is not a failure.
                        if (e == SpeechRecognizer.ERROR_NO_MATCH || e == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) finish("", null);
                        else finish(null, "speech recognition error " + e);
                    }
                    @Override public void onReadyForSpeech(Bundle b) {}
                    @Override public void onBeginningOfSpeech() {}
                    @Override public void onRmsChanged(float v) {}
                    @Override public void onBufferReceived(byte[] b) {}
                    @Override public void onEndOfSpeech() {}
                    @Override public void onPartialResults(Bundle b) {}
                    @Override public void onEvent(int t, Bundle b) {}
                });
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
                i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, pipe[0]);
                i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1);
                i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT);
                i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000);
                rec.startListening(i);
                Executors.newSingleThreadExecutor().execute(() -> {
                    try (OutputStream out = new ParcelFileDescriptor.AutoCloseOutputStream(pipe[1])) {
                        out.write(wav, 44, Math.max(0, wav.length - 44));
                    } catch (Exception ignored) {
                    }
                });
            } catch (Exception e) {
                r.fail("speech recognition: " + e.getMessage());
            }
        });
    }
}
