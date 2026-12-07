package cn.edu.nju.assignmenthub;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "NjuNative")
public class NjuNativePlugin extends Plugin {
    public static final String PREFS_NAME = "nju_hub_bg_state";
    public static final String KEY_STATE_JSON = "state_json";
    public static final String KEY_REPORT_JSON = "report_json";
    public static final String WORK_NAME = "nju_hub_periodic_sync";

    private final ExecutorService executor = Executors.newCachedThreadPool();

    @PluginMethod
    public void httpRequest(PluginCall call) {
        final String urlStr = call.getString("url");
        if (urlStr == null || urlStr.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        final String method = call.getString("method", "GET").toUpperCase();
        final JSObject headersObj = call.getObject("headers", new JSObject());
        final boolean followRedirects = call.getBoolean("followRedirects", false);
        final String bodyType = call.getString("bodyType", "none");
        final String bodyText = call.getString("bodyText", null);
        final String bodyBase64 = call.getString("bodyBase64", null);
        final JSArray multipartParts = call.getArray("multipartParts");

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod(method);
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(followRedirects);
                conn.setUseCaches(false);

                Iterator<String> keys = headersObj.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    String v = headersObj.optString(k, null);
                    if (v != null) {
                        conn.setRequestProperty(k, v);
                    }
                }

                if (!"GET".equals(method) && !"HEAD".equals(method) && !"none".equals(bodyType)) {
                    conn.setDoOutput(true);
                    if ("multipart".equals(bodyType) && multipartParts != null) {
                        String boundary = "----NjuHubMobile" + UUID.randomUUID().toString().replace("-", "");
                        conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        for (int i = 0; i < multipartParts.length(); i++) {
                            JSONObject part = multipartParts.getJSONObject(i);
                            String name = part.optString("name", "file");
                            String kind = part.optString("kind", "text");
                            baos.write(("--" + boundary + "\r\n").getBytes(StandardCharsets.UTF_8));
                            if ("file".equals(kind)) {
                                String filename = part.optString("filename", "upload.bin");
                                String mime = part.optString("mimeType", "application/octet-stream");
                                String b64 = part.optString("base64", "");
                                byte[] fileBytes = Base64.decode(b64, Base64.DEFAULT);
                                baos.write(("Content-Disposition: form-data; name=\"" + name + "\"; filename=\"" + filename + "\"\r\n").getBytes(StandardCharsets.UTF_8));
                                baos.write(("Content-Type: " + mime + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                                baos.write(fileBytes);
                                baos.write("\r\n".getBytes(StandardCharsets.UTF_8));
                            } else {
                                String val = part.optString("value", "");
                                baos.write(("Content-Disposition: form-data; name=\"" + name + "\"\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                                baos.write(val.getBytes(StandardCharsets.UTF_8));
                                baos.write("\r\n".getBytes(StandardCharsets.UTF_8));
                            }
                        }
                        baos.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                        byte[] payloadBytes = baos.toByteArray();
                        conn.setFixedLengthStreamingMode(payloadBytes.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(payloadBytes);
                        }
                    } else if ("base64".equals(bodyType) && bodyBase64 != null) {
                        byte[] raw = Base64.decode(bodyBase64, Base64.DEFAULT);
                        conn.setFixedLengthStreamingMode(raw.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(raw);
                        }
                    } else if (bodyText != null) {
                        byte[] raw = bodyText.getBytes(StandardCharsets.UTF_8);
                        conn.setFixedLengthStreamingMode(raw.length);
                        try (OutputStream os = conn.getOutputStream()) {
                            os.write(raw);
                        }
                    }
                }

                int status = conn.getResponseCode();
                InputStream is = (status >= 400) ? conn.getErrorStream() : conn.getInputStream();
                byte[] respBytes = readAllBytes(is);

                JSObject respHeaders = new JSObject();
                JSArray setCookies = new JSArray();
                Map<String, List<String>> headerFields = conn.getHeaderFields();
                String contentType = "";
                if (headerFields != null) {
                    for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                        String hk = entry.getKey();
                        List<String> vals = entry.getValue();
                        if (hk == null || vals == null || vals.isEmpty()) continue;
                        if (hk.equalsIgnoreCase("Set-Cookie")) {
                            for (String sc : vals) {
                                setCookies.put(sc);
                            }
                        } else {
                            String joined = String.join(", ", vals);
                            respHeaders.put(hk.toLowerCase(), joined);
                            if (hk.equalsIgnoreCase("Content-Type")) {
                                contentType = joined.toLowerCase();
                            }
                        }
                    }
                }

                boolean isTextLike = contentType.isEmpty()
                        || contentType.contains("text")
                        || contentType.contains("json")
                        || contentType.contains("javascript")
                        || contentType.contains("xml")
                        || contentType.contains("html")
                        || contentType.contains("form-urlencoded");

                JSObject ret = new JSObject();
                ret.put("status", status);
                ret.put("finalUrl", conn.getURL() != null ? conn.getURL().toString() : urlStr);
                ret.put("headers", respHeaders);
                ret.put("setCookies", setCookies);
                if (isTextLike) {
                    ret.put("bodyText", new String(respBytes, StandardCharsets.UTF_8));
                } else {
                    ret.put("bodyBase64", Base64.encodeToString(respBytes, Base64.NO_WRAP));
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("HTTP request failed: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void webViewLogin(PluginCall call) {
        Intent intent = new Intent(getContext(), WebViewLoginActivity.class);
        intent.putExtra(WebViewLoginActivity.EXTRA_MODE, call.getString("mode", "nju-sso"));
        intent.putExtra(WebViewLoginActivity.EXTRA_ENTRY_URL, call.getString("entryUrl", ""));
        intent.putExtra(WebViewLoginActivity.EXTRA_TITLE, call.getString("title", "平台登录"));
        startActivityForResult(call, intent, "onWebViewLoginResult");
    }

    @ActivityCallback
    private void onWebViewLoginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject ret = new JSObject();
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            ret.put("cancelled", true);
            call.resolve(ret);
            return;
        }
        String jsonStr = result.getData().getStringExtra(WebViewLoginActivity.RESULT_COOKIES_JSON);
        ret.put("cancelled", false);
        try {
            ret.put("cookiesByPlatform", new JSObject(jsonStr != null ? jsonStr : "{}"));
        } catch (Exception e) {
            ret.put("cookiesByPlatform", new JSObject());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void syncBackgroundState(PluginCall call) {
        String stateJson = call.getString("stateJson", "{}");
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_STATE_JSON, stateJson).apply();
        call.resolve();
    }

    @PluginMethod
    public void getBackgroundSyncReport(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String report = prefs.getString(KEY_REPORT_JSON, "");
        JSObject ret = new JSObject();
        ret.put("reportJson", report);
        call.resolve(ret);
    }

    @PluginMethod
    public void configureBackgroundSync(PluginCall call) {
        boolean enabled = call.getBoolean("enabled", true);
        int intervalMinutes = Math.max(15, call.getInt("intervalMinutes", 30));
        WorkManager wm = WorkManager.getInstance(getContext());

        if (!enabled) {
            wm.cancelUniqueWork(WORK_NAME);
            call.resolve();
            return;
        }

        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();

        PeriodicWorkRequest req = new PeriodicWorkRequest.Builder(
                SyncWorker.class,
                intervalMinutes,
                TimeUnit.MINUTES
        ).setConstraints(constraints).build();

        wm.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, req);
        call.resolve();
    }

    @PluginMethod
    public void triggerImmediateSync(PluginCall call) {
        Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(SyncWorker.class)
                .setConstraints(constraints)
                .build();
        WorkManager.getInstance(getContext()).enqueue(req);
        call.resolve();
    }

    @PluginMethod
    public void downloadAndOpen(PluginCall call) {
        final String urlStr = call.getString("url", "");
        final String filename = call.getString("filename", "attachment.bin");
        final String cookieHeader = call.getString("cookieHeader", "");
        final String referer = call.getString("referer", "");

        if (urlStr.isEmpty()) {
            call.reject("Missing url");
            return;
        }

        executor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(urlStr);
                conn = (HttpURLConnection) url.openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(true);
                if (!cookieHeader.isEmpty()) conn.setRequestProperty("Cookie", cookieHeader);
                if (!referer.isEmpty()) conn.setRequestProperty("Referer", referer);
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) Chrome/132.0.0.0 Mobile Safari/537.36");

                int status = conn.getResponseCode();
                if (status >= 400) {
                    call.reject("下载失败 (HTTP " + status + ")");
                    return;
                }

                String safeName = filename.replaceAll("[\\\\/:*?\"<>|]", "_");
                File dir = new File(getContext().getCacheDir(), "attachments");
                if (!dir.exists()) dir.mkdirs();
                File outFile = new File(dir, safeName);

                try (InputStream is = conn.getInputStream(); FileOutputStream fos = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = is.read(buf)) != -1) {
                        fos.write(buf, 0, n);
                    }
                }

                String ext = "";
                int dot = safeName.lastIndexOf('.');
                if (dot >= 0 && dot < safeName.length() - 1) {
                    ext = safeName.substring(dot + 1).toLowerCase();
                }
                String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mime == null || mime.isEmpty()) {
                    String ct = conn.getContentType();
                    mime = (ct != null && !ct.isEmpty()) ? ct.split(";")[0].trim() : "*/*";
                }

                Uri contentUri = FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        outFile
                );
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setDataAndType(contentUri, mime);
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(Intent.createChooser(viewIntent, "打开附件: " + safeName)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                call.resolve();
            } catch (Exception e) {
                call.reject("打开附件失败: " + e.getMessage(), e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    @PluginMethod
    public void getDynamicColorPalette(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("apiLevel", Build.VERSION.SDK_INT);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            ret.put("supported", false);
            call.resolve(ret);
            return;
        }
        try {
            Context ctx = getContext();
            JSObject light = new JSObject();
            light.put("--md-sys-color-primary", hexColor(ctx, android.R.color.system_accent1_600));
            light.put("--md-sys-color-on-primary", hexColor(ctx, android.R.color.system_accent1_0));
            light.put("--md-sys-color-primary-container", hexColor(ctx, android.R.color.system_accent1_100));
            light.put("--md-sys-color-on-primary-container", hexColor(ctx, android.R.color.system_accent1_900));
            light.put("--md-sys-color-secondary", hexColor(ctx, android.R.color.system_accent2_600));
            light.put("--md-sys-color-on-secondary", hexColor(ctx, android.R.color.system_accent2_0));
            light.put("--md-sys-color-secondary-container", hexColor(ctx, android.R.color.system_accent2_100));
            light.put("--md-sys-color-on-secondary-container", hexColor(ctx, android.R.color.system_accent2_900));
            light.put("--md-sys-color-tertiary", hexColor(ctx, android.R.color.system_accent3_600));
            light.put("--md-sys-color-on-tertiary", hexColor(ctx, android.R.color.system_accent3_0));
            light.put("--md-sys-color-tertiary-container", hexColor(ctx, android.R.color.system_accent3_100));
            light.put("--md-sys-color-on-tertiary-container", hexColor(ctx, android.R.color.system_accent3_900));
            light.put("--md-sys-color-surface", hexColor(ctx, android.R.color.system_neutral1_10));
            light.put("--md-sys-color-surface-container-lowest", hexColor(ctx, android.R.color.system_neutral1_0));
            light.put("--md-sys-color-surface-container-low", hexColor(ctx, android.R.color.system_neutral1_50));
            light.put("--md-sys-color-surface-container", hexColor(ctx, android.R.color.system_neutral1_100));
            light.put("--md-sys-color-surface-container-high", hexColor(ctx, android.R.color.system_neutral2_100));
            light.put("--md-sys-color-surface-container-highest", hexColor(ctx, android.R.color.system_neutral2_200));
            light.put("--md-sys-color-on-surface", hexColor(ctx, android.R.color.system_neutral1_900));
            light.put("--md-sys-color-on-surface-variant", hexColor(ctx, android.R.color.system_neutral2_700));
            light.put("--md-sys-color-outline", hexColor(ctx, android.R.color.system_neutral2_500));
            light.put("--md-sys-color-outline-variant", hexColor(ctx, android.R.color.system_neutral2_200));

            JSObject dark = new JSObject();
            dark.put("--md-sys-color-primary", hexColor(ctx, android.R.color.system_accent1_200));
            dark.put("--md-sys-color-on-primary", hexColor(ctx, android.R.color.system_accent1_800));
            dark.put("--md-sys-color-primary-container", hexColor(ctx, android.R.color.system_accent1_700));
            dark.put("--md-sys-color-on-primary-container", hexColor(ctx, android.R.color.system_accent1_100));
            dark.put("--md-sys-color-secondary", hexColor(ctx, android.R.color.system_accent2_200));
            dark.put("--md-sys-color-on-secondary", hexColor(ctx, android.R.color.system_accent2_800));
            dark.put("--md-sys-color-secondary-container", hexColor(ctx, android.R.color.system_accent2_700));
            dark.put("--md-sys-color-on-secondary-container", hexColor(ctx, android.R.color.system_accent2_100));
            dark.put("--md-sys-color-tertiary", hexColor(ctx, android.R.color.system_accent3_200));
            dark.put("--md-sys-color-on-tertiary", hexColor(ctx, android.R.color.system_accent3_800));
            dark.put("--md-sys-color-tertiary-container", hexColor(ctx, android.R.color.system_accent3_700));
            dark.put("--md-sys-color-on-tertiary-container", hexColor(ctx, android.R.color.system_accent3_100));
            dark.put("--md-sys-color-surface", hexColor(ctx, android.R.color.system_neutral1_900));
            dark.put("--md-sys-color-surface-container-lowest", hexColor(ctx, android.R.color.system_neutral1_1000));
            dark.put("--md-sys-color-surface-container-low", hexColor(ctx, android.R.color.system_neutral1_800));
            dark.put("--md-sys-color-surface-container", hexColor(ctx, android.R.color.system_neutral2_800));
            dark.put("--md-sys-color-surface-container-high", hexColor(ctx, android.R.color.system_neutral2_700));
            dark.put("--md-sys-color-surface-container-highest", hexColor(ctx, android.R.color.system_neutral1_700));
            dark.put("--md-sys-color-on-surface", hexColor(ctx, android.R.color.system_neutral1_100));
            dark.put("--md-sys-color-on-surface-variant", hexColor(ctx, android.R.color.system_neutral2_200));
            dark.put("--md-sys-color-outline", hexColor(ctx, android.R.color.system_neutral2_400));
            dark.put("--md-sys-color-outline-variant", hexColor(ctx, android.R.color.system_neutral2_700));

            ret.put("supported", true);
            ret.put("light", light);
            ret.put("dark", dark);
            call.resolve(ret);
        } catch (Exception e) {
            ret.put("supported", false);
            ret.put("error", e.getMessage());
            call.resolve(ret);
        }
    }

    private static String hexColor(Context ctx, int resId) {
        int c = ContextCompat.getColor(ctx, resId);
        return String.format("#%06X", (0xFFFFFF & c));
    }

    @PluginMethod
    public void openBatterySettings(PluginCall call) {
        try {
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
            } else {
                intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getContext().getPackageName()));
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.parse("package:" + getContext().getPackageName()));
                fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(fallback);
                call.resolve();
            } catch (Exception ex) {
                call.reject(ex.getMessage());
            }
        }
    }

    private static byte[] readAllBytes(InputStream is) throws Exception {
        if (is == null) return new byte[0];
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        try {
            while ((n = is.read(buf)) != -1) {
                baos.write(buf, 0, n);
            }
        } finally {
            try {
                is.close();
            } catch (Exception ignored) {
            }
        }
        return baos.toByteArray();
    }
}
