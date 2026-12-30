package app.fairweather;

import android.Manifest;
import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.util.Locale;
import org.json.JSONObject;

/** Hosts the bundled UI. It is served from a private https origin because WebView only allows location on secure pages. */
public class MainActivity extends Activity {
    private static final String HOST = "fairweather.invalid";
    private static final String ORIGIN = "https://" + HOST;
    private static final int ASK_LOCATION = 1;

    private WebView web;
    private String insets = "";
    private GeolocationPermissions.Callback pendingLocation;
    private String pendingOrigin;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.sky));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);

        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        else web.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        web.setOnApplyWindowInsetsListener((v, w) -> {
            int top, bottom;
            if (Build.VERSION.SDK_INT >= 30) {
                Insets i = w.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                top = i.top;
                bottom = i.bottom;
            } else {
                top = w.getSystemWindowInsetTop();
                bottom = w.getSystemWindowInsetBottom();
            }
            float d = getResources().getDisplayMetrics().density;
            insets = String.format(Locale.ROOT, "{const s=document.documentElement.style;s.setProperty('--top','%.1fpx');s.setProperty('--bottom','%.1fpx')}", top / d, bottom / d);
            web.evaluateJavascript(insets, null);
            return w;
        });

        web.addJavascriptInterface(new Bridge(getApplicationContext()), "FairweatherApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String name = u.getLastPathSegment();
                if (name == null) name = "index.html";
                String type = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css" : "text/javascript";
                try {
                    return new WebResourceResponse(type, "utf-8", getAssets().open(name));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", null, null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (HOST.equals(r.getUrl().getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()));
                } catch (ActivityNotFoundException ignored) {
                    // No browser installed: stay where we are.
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView v, String url) {
                if (!insets.isEmpty()) v.evaluateJavascript(insets, null);
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                if (mayLocate()) {
                    cb.invoke(origin, true, false);
                } else {
                    pendingLocation = cb;
                    pendingOrigin = origin;
                    requestPermissions(new String[] {Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION}, ASK_LOCATION);
                }
            }
        });

        setContentView(web);
        web.loadUrl(ORIGIN + "/index.html");
    }

    /** What the page may ask of Android. Only the bundled page ever loads in this WebView; links open in the browser. */
    static final class Bridge {
        private final Context app;

        Bridge(Context app) {
            this.app = app;
        }

        /** place is {name, lat, lon, f} or empty; forecast is the API's answer for it, or empty if unchanged. */
        @JavascriptInterface
        public void updateWidgets(String place, String forecast) {
            WidgetStore store = new WidgetStore(app);
            store.setPlace(place);
            JSONObject p = store.place();
            if (p != null && !forecast.isEmpty()) store.setForecast(p, forecast);
            WeatherWidget.drawAll(app);
        }

        @JavascriptInterface
        public boolean canAddWidget() {
            return AppWidgetManager.getInstance(app).isRequestPinAppWidgetSupported();
        }

        @JavascriptInterface
        public void addWidget() {
            AppWidgetManager.getInstance(app).requestPinAppWidget(new ComponentName(app, WeatherWidget.class), null, null);
        }
    }

    private boolean mayLocate() {
        return checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code == ASK_LOCATION && pendingLocation != null) {
            pendingLocation.invoke(pendingOrigin, mayLocate(), false);
            pendingLocation = null;
        }
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.goBack ? goBack() : false", handled -> {
            if (!"true".equals(handled)) finish();
        });
    }

    @Override
    protected void onPause() {
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }
}
