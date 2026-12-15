package com.limorelay.app;

import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

// Opens the live site and adds the app layer (www/app-layer.js) to every page:
// bottom tab bar icons, fingerprint sign-in, haptics, share sheet, driver GPS
// that keeps going in the background, pull-to-refresh and App settings.
public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final String js = readAsset("public/app-layer.js");
        if (js == null || bridge == null) return;
        WebView web = bridge.getWebView();
        // Best way: the script runs before the page's own scripts on every load.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                Uri u = Uri.parse(bridge.getServerUrl());
                String origin = u.getScheme() + "://" + u.getHost();
                WebViewCompat.addDocumentStartJavaScript(web, js, Collections.singleton(origin));
            } catch (Exception ignored) {
                // falls back to the page-loaded hook below
            }
        }
        // Also after each page load (the script runs only once per page), so the
        // first page and older phones get it too.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public void onPageLoaded(WebView webView) {
                webView.evaluateJavascript(js, null);
            }
        });
    }

    private String readAsset(String path) {
        try (InputStream in = getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return null;
        }
    }
}
