package com.rushpoint.game;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;

import androidx.core.splashscreen.SplashScreen;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewOutcomeReceiver;
import androidx.webkit.WebViewStartUpConfig;
import androidx.webkit.WebViewStartUpResult;
import androidx.webkit.WebViewStartupException;

import java.util.concurrent.ForkJoinPool;

// Capacitor inflates a WebView synchronously in BridgeActivity.onCreate.
// Keep the launcher lightweight until the provider is ready, then transfer
// the system splash to the game without leaving a launcher on the back stack.
public final class MainActivity extends Activity {
    private boolean ready;
    private boolean resumed;
    private final Runnable fallback = this::onWebViewReady;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        super.onCreate(savedInstanceState);
        splash.setKeepOnScreenCondition(() -> true);
        getWindow().getDecorView().postDelayed(fallback, 2500);
        WebViewStartUpConfig config = new WebViewStartUpConfig.Builder(ForkJoinPool.commonPool())
                .setShouldRunUiThreadStartUpTasks(true)
                .build();
        WebViewCompat.startUpWebView(getApplicationContext(), config,
                new WebViewOutcomeReceiver<WebViewStartUpResult, WebViewStartupException>() {
                    @Override public void onResult(WebViewStartUpResult result) {
                        onWebViewReady();
                    }

                    @Override public void onError(WebViewStartupException error) {
                        Log.w("Rushpoint", "WebView warmup unavailable, using normal startup", error);
                        onWebViewReady();
                    }
                });
    }

    private void onWebViewReady() {
        ready = true;
        if (resumed) openGame();
    }

    private void openGame() {
        if (isFinishing() || isDestroyed()) return;
        startActivity(new Intent(this, GameActivity.class).addFlags(Intent.FLAG_ACTIVITY_NO_ANIMATION));
        finish();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        if (ready) openGame();
    }

    @Override protected void onPause() {
        resumed = false;
        super.onPause();
    }

    @Override protected void onDestroy() {
        getWindow().getDecorView().removeCallbacks(fallback);
        super.onDestroy();
    }
}
