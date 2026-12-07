package cn.edu.nju.assignmenthub;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatActivity;
import org.json.JSONObject;
import java.util.LinkedHashMap;
import java.util.Map;

public class WebViewLoginActivity extends AppCompatActivity {
    public static final String EXTRA_MODE = "mode";
    public static final String EXTRA_ENTRY_URL = "entryUrl";
    public static final String EXTRA_TITLE = "title";
    public static final String RESULT_COOKIES_JSON = "cookiesJson";

    private String mode = "nju-sso";
    private WebView webView;
    private TextView statusLabel;
    private boolean lmsCaptured = false;
    private boolean amsStepStarted = false;
    private boolean finishedOnce = false;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        mode = getIntent().getStringExtra(EXTRA_MODE);
        if (mode == null) mode = "nju-sso";
        String entryUrl = getIntent().getStringExtra(EXTRA_ENTRY_URL);
        if (entryUrl == null || entryUrl.isEmpty()) {
            entryUrl = "https://lms.nju.edu.cn/user/index";
        }
        String title = getIntent().getStringExtra(EXTRA_TITLE);
        if (title == null || title.isEmpty()) {
            title = "平台账号登录";
        }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));

        // Top toolbar
        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setBackgroundColor(Color.parseColor("#63065f"));
        int pad = dp(10);
        bar.setPadding(pad, dp(36), pad, pad);

        Button cancelBtn = new Button(this);
        cancelBtn.setText("取消");
        cancelBtn.setTextColor(Color.WHITE);
        cancelBtn.setBackgroundColor(Color.TRANSPARENT);
        cancelBtn.setOnClickListener(v -> {
            setResult(Activity.RESULT_CANCELED);
            finish();
        });

        statusLabel = new TextView(this);
        statusLabel.setText(title);
        statusLabel.setTextColor(Color.WHITE);
        statusLabel.setTextSize(15f);
        statusLabel.setPadding(dp(8), 0, dp(8), 0);
        LinearLayout.LayoutParams titleParams = new LinearLayout.LayoutParams(
                0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f
        );
        statusLabel.setLayoutParams(titleParams);

        Button doneBtn = new Button(this);
        doneBtn.setText("同步完成");
        doneBtn.setTextColor(Color.WHITE);
        doneBtn.setBackgroundColor(Color.parseColor("#8b2b87"));
        doneBtn.setOnClickListener(v -> harvestAndFinish());

        bar.addView(cancelBtn);
        bar.addView(statusLabel);
        bar.addView(doneBtn);

        webView = new WebView(this);
        LinearLayout.LayoutParams wvParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f
        );
        webView.setLayoutParams(wvParams);

        CookieManager cm = CookieManager.getInstance();
        cm.setAcceptCookie(true);
        cm.setAcceptThirdPartyCookies(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(
                "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36"
        );

        webView.setWebChromeClient(new WebChromeClient());
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if (scheme != null && (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) {
                    return false;
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                if (url == null || finishedOnce) return;
                CookieManager.getInstance().flush();
                checkAutoCapture(url);
            }
        });

        root.addView(bar);
        root.addView(webView);
        setContentView(root);

        webView.loadUrl(entryUrl);
    }

    private void checkAutoCapture(String url) {
        Uri uri = Uri.parse(url);
        String host = uri.getHost() != null ? uri.getHost().toLowerCase() : "";
        String path = uri.getPath() != null ? uri.getPath().toLowerCase() : "";

        if ("nju-sso".equals(mode)) {
            boolean isLmsLoggedIn = host.equals("lms.nju.edu.cn")
                    && !path.contains("login")
                    && !path.contains("cas");
            boolean isAmsLoggedIn = host.equals("ams.nju.edu.cn")
                    && path.startsWith("/work1/")
                    && !path.contains("login");

            if (isLmsLoggedIn && !amsStepStarted) {
                lmsCaptured = true;
                amsStepStarted = true;
                statusLabel.setText("LMS 已登录，正在同步 AMS…");
                webView.postDelayed(() -> {
                    if (!finishedOnce) {
                        webView.loadUrl("https://ams.nju.edu.cn/work1/cas.htm");
                    }
                }, 700);
            } else if (isAmsLoggedIn && lmsCaptured) {
                statusLabel.setText("LMS & AMS 同步完成！");
                webView.postDelayed(this::harvestAndFinish, 600);
            }
        } else if ("chaoxing".equals(mode)) {
            boolean isCxLoggedIn = (host.equals("i.chaoxing.com") || host.endsWith(".chaoxing.com"))
                    && !host.contains("passport2")
                    && !path.contains("/login");
            if (isCxLoggedIn) {
                statusLabel.setText("学习通登录成功！");
                webView.postDelayed(this::harvestAndFinish, 700);
            }
        }
    }

    private String mergeCookieStrings(String... sources) {
        Map<String, String> map = new LinkedHashMap<>();
        for (String src : sources) {
            if (src == null || src.trim().isEmpty()) continue;
            for (String part : src.split(";")) {
                int eq = part.indexOf('=');
                if (eq <= 0) continue;
                String k = part.substring(0, eq).trim();
                String v = part.substring(eq + 1).trim();
                if (!k.isEmpty()) map.put(k, v);
            }
        }
        StringBuilder sb = new StringBuilder();
        for (Map.Entry<String, String> e : map.entrySet()) {
            if (sb.length() > 0) sb.append("; ");
            sb.append(e.getKey()).append('=').append(e.getValue());
        }
        return sb.toString();
    }

    private void harvestAndFinish() {
        if (finishedOnce) return;
        finishedOnce = true;
        CookieManager cm = CookieManager.getInstance();
        cm.flush();

        JSONObject result = new JSONObject();
        try {
            if ("nju-sso".equals(mode)) {
                String lmsCookie = mergeCookieStrings(
                        cm.getCookie("https://lms.nju.edu.cn"),
                        cm.getCookie("https://lms.nju.edu.cn/user/index")
                );
                String amsCookie = mergeCookieStrings(
                        cm.getCookie("https://ams.nju.edu.cn"),
                        cm.getCookie("https://ams.nju.edu.cn/work1/")
                );
                if (!lmsCookie.isEmpty()) result.put("lms", lmsCookie);
                if (!amsCookie.isEmpty()) result.put("ams", amsCookie);
            } else if ("chaoxing".equals(mode)) {
                String cxCookie = mergeCookieStrings(
                        cm.getCookie("https://chaoxing.com"),
                        cm.getCookie("https://i.chaoxing.com"),
                        cm.getCookie("https://mooc1.chaoxing.com"),
                        cm.getCookie("https://mooc2-ans.chaoxing.com")
                );
                if (!cxCookie.isEmpty()) result.put("chaoxing", cxCookie);
            }
        } catch (Exception ignored) {
        }

        Intent data = new Intent();
        data.putExtra(RESULT_COOKIES_JSON, result.toString());
        setResult(Activity.RESULT_OK, data);
        finish();
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
