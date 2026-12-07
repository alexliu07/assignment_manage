package cn.edu.nju.assignmenthub;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Lightweight native Android WorkManager background worker.
 * Periodically polls LMS, AMS, Chaoxing, and DotOJ platforms even when the app is closed,
 * detects newly published pending assignments, and fires native Android notifications
 * while respecting quiet hours and deduplicating alerts.
 */
public class SyncWorker extends Worker {
    private static final String CHANNEL_NEW = "nju_new_assignments";
    private static final String CHANNEL_AUTH = "nju_auth_alerts";
    private static final String USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36";

    private static class FoundItem {
        final String uid;
        final String platform;
        final String courseName;
        final String title;
        final String deadlineText;
        final boolean isExam;

        FoundItem(String uid, String platform, String courseName, String title, String deadlineText, boolean isExam) {
            this.uid = uid;
            this.platform = platform;
            this.courseName = courseName;
            this.title = title;
            this.deadlineText = deadlineText;
            this.isExam = isExam;
        }
    }

    public SyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context ctx = getApplicationContext();
        SharedPreferences prefs = ctx.getSharedPreferences(NjuNativePlugin.PREFS_NAME, Context.MODE_PRIVATE);
        String stateStr = prefs.getString(NjuNativePlugin.KEY_STATE_JSON, null);
        if (stateStr == null || stateStr.isEmpty()) {
            return Result.success();
        }

        try {
            JSONObject state = new JSONObject(stateStr);
            JSONObject settings = state.optJSONObject("reminderSettings");
            if (settings == null) settings = new JSONObject();

            boolean enabled = settings.optBoolean("enabled", true);
            boolean notifyNew = settings.optBoolean("notifyNewAssignments", true);
            if (!enabled || !notifyNew) {
                return Result.success();
            }

            JSONObject knownObj = state.optJSONObject("knownAssignmentIds");
            boolean initialized = knownObj != null && knownObj.optBoolean("initialized", false);
            Set<String> knownIds = new HashSet<>();
            if (knownObj != null) {
                JSONArray arr = knownObj.optJSONArray("ids");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        String id = arr.optString(i, "");
                        if (!id.isEmpty()) knownIds.add(id);
                    }
                }
            }

            // Merge previously discovered IDs from prior background runs
            String prevReportStr = prefs.getString(NjuNativePlugin.KEY_REPORT_JSON, "");
            Set<String> notifiedExpired = new HashSet<>();
            if (prevReportStr != null && !prevReportStr.isEmpty()) {
                try {
                    JSONObject prevReport = new JSONObject(prevReportStr);
                    JSONArray prevIds = prevReport.optJSONArray("knownIds");
                    if (prevIds != null) {
                        for (int i = 0; i < prevIds.length(); i++) {
                            knownIds.add(prevIds.optString(i, ""));
                        }
                    }
                    JSONArray prevExp = prevReport.optJSONArray("notifiedExpired");
                    if (prevExp != null) {
                        for (int i = 0; i < prevExp.length(); i++) {
                            notifiedExpired.add(prevExp.optString(i, ""));
                        }
                    }
                } catch (Exception ignored) {
                }
            }

            JSONObject sessions = state.optJSONObject("sessions");
            if (sessions == null) sessions = new JSONObject();
            JSONObject savedCreds = state.optJSONObject("savedCreds");
            if (savedCreds == null) savedCreds = new JSONObject();

            List<FoundItem> discovered = new ArrayList<>();
            List<String> newlyExpired = new ArrayList<>();

            // 1. LMS (JSON API)
            String lmsCookie = buildCookieHeader(sessions.optJSONObject("lms"));
            if (!lmsCookie.isEmpty()) {
                int code = pollLms(lmsCookie, discovered);
                if (code == 401) newlyExpired.add("智汇南雍 (LMS)");
                else notifiedExpired.remove("智汇南雍 (LMS)");
            }

            // 2. DotOJ C (114.212.200.233:9036) & CPL OJ (public.oj.cpl.icu)
            pollDotOj("dotoj-c", "C语言 dotOJ", "http://114.212.200.233:9036",
                    sessions.optJSONObject("dotoj-c"), savedCreds.optJSONObject("dotoj-c"), discovered);
            pollDotOj("cpl-oj", "CPL OJ", "https://public.oj.cpl.icu",
                    sessions.optJSONObject("cpl-oj"), savedCreds.optJSONObject("cpl-oj"), discovered);

            // 3. AMS auth & homework list quick check
            String amsCookie = buildCookieHeader(sessions.optJSONObject("ams"));
            if (!amsCookie.isEmpty()) {
                int code = pollAms(amsCookie, discovered);
                if (code == 401) newlyExpired.add("作业提交系统 (AMS)");
                else notifiedExpired.remove("作业提交系统 (AMS)");
            }

            // 4. Chaoxing auth validity check
            String cxCookie = buildCookieHeader(sessions.optJSONObject("chaoxing"));
            if (!cxCookie.isEmpty()) {
                int code = checkChaoxingAuth(cxCookie);
                if (code == 401) newlyExpired.add("学习通");
                else notifiedExpired.remove("学习通");
            }

            ensureChannels(ctx);
            boolean inQuiet = isInQuietHours(settings);
            int newCount = 0;

            if (initialized) {
                for (FoundItem item : discovered) {
                    if (!knownIds.contains(item.uid)) {
                        knownIds.add(item.uid);
                        newCount++;
                        if (!inQuiet && newCount <= 5) {
                            String typeLbl = item.isExam ? "新测试" : "新作业";
                            String body = item.title + (item.deadlineText.isEmpty() ? "" : "（截止：" + item.deadlineText + "）");
                            postNotification(
                                    ctx,
                                    CHANNEL_NEW,
                                    ("bg_new:" + item.uid).hashCode(),
                                    "发现" + typeLbl + " · " + item.courseName,
                                    body
                            );
                        }
                    }
                }
            } else {
                for (FoundItem item : discovered) {
                    knownIds.add(item.uid);
                }
            }

            // Gentle auth-expired alert (only once per platform until re-authenticated)
            for (String pName : newlyExpired) {
                if (!notifiedExpired.contains(pName)) {
                    notifiedExpired.add(pName);
                    if (!inQuiet) {
                        postNotification(
                                ctx,
                                CHANNEL_AUTH,
                                ("bg_exp:" + pName).hashCode(),
                                pName + " 登录已过期",
                                "点击打开南大作业助手重新登录，以免漏收新作业提醒"
                        );
                    }
                }
            }

            // Save background sync report
            JSONObject report = new JSONObject();
            report.put("lastSyncAt", System.currentTimeMillis());
            report.put("lastNewCount", newCount);
            report.put("totalChecked", discovered.size());
            JSONArray outIds = new JSONArray();
            for (String id : knownIds) outIds.put(id);
            report.put("knownIds", outIds);
            JSONArray outExp = new JSONArray();
            for (String ex : notifiedExpired) outExp.put(ex);
            report.put("notifiedExpired", outExp);

            prefs.edit().putString(NjuNativePlugin.KEY_REPORT_JSON, report.toString()).apply();
            return Result.success();
        } catch (Exception e) {
            return Result.retry();
        }
    }

    private int pollLms(String cookie, List<FoundItem> out) {
        try {
            SimpleResp cResp = httpGet("https://lms.nju.edu.cn/api/my-courses?page=1&page_size=50", cookie, null);
            if (cResp.status == 401 || cResp.isSsoRedirect) return 401;
            if (cResp.status < 200 || cResp.status >= 300) return cResp.status;

            JSONObject cJson = new JSONObject(cResp.body);
            JSONArray courses = cJson.optJSONArray("courses");
            if (courses == null) return 200;

            for (int i = 0; i < Math.min(courses.length(), 25); i++) {
                JSONObject c = courses.getJSONObject(i);
                long cid = c.optLong("id", 0);
                if (cid <= 0) continue;
                String cname = c.optString("name", "智汇南雍");

                // Homeworks
                SimpleResp hwResp = httpGet(
                        "https://lms.nju.edu.cn/api/courses/" + cid + "/homework-activities?page=1&page_size=50",
                        cookie, null
                );
                if (hwResp.status >= 200 && hwResp.status < 300) {
                    JSONObject hwJson = new JSONObject(hwResp.body);
                    JSONArray list = hwJson.optJSONArray("homework_activities");
                    if (list != null) {
                        for (int j = 0; j < list.length(); j++) {
                            JSONObject hw = list.getJSONObject(j);
                            boolean submitted = hw.optBoolean("submitted", false);
                            boolean closed = hw.optBoolean("is_closed", false);
                            if (!submitted && !closed) {
                                String id = String.valueOf(hw.optLong("id", 0));
                                String title = hw.optString("title", "LMS 作业");
                                String dl = shortDeadline(hw.optString("end_time", ""));
                                out.add(new FoundItem("lms:" + id, "lms", cname, title, dl, false));
                            }
                        }
                    }
                }

                // Exams
                SimpleResp exResp = httpGet(
                        "https://lms.nju.edu.cn/api/courses/" + cid + "/exams?page=1&page_size=50",
                        cookie, null
                );
                if (exResp.status >= 200 && exResp.status < 300) {
                    JSONObject exJson = new JSONObject(exResp.body);
                    JSONArray list = exJson.optJSONArray("exams");
                    if (list != null) {
                        for (int j = 0; j < list.length(); j++) {
                            JSONObject ex = list.getJSONObject(j);
                            boolean submitted = ex.optInt("submitted_times", 0) > 0;
                            boolean closed = ex.optBoolean("is_closed", false);
                            if (!submitted && !closed) {
                                String id = String.valueOf(ex.optLong("id", 0));
                                String title = ex.optString("title", "LMS 测试");
                                String dl = shortDeadline(ex.optString("end_time", ""));
                                out.add(new FoundItem("lms:exam-" + id, "lms", cname, title, dl, true));
                            }
                        }
                    }
                }
            }
            return 200;
        } catch (Exception e) {
            return 500;
        }
    }

    private void pollDotOj(
            String platformId,
            String displayName,
            String baseUrl,
            JSONObject sessObj,
            JSONObject credObj,
            List<FoundItem> out
    ) {
        try {
            String token = "";
            if (sessObj != null && sessObj.optJSONObject("tokenData") != null) {
                token = sessObj.optJSONObject("tokenData").optString("token", "");
            }
            if (token.isEmpty() && credObj != null) {
                token = loginDotOj(baseUrl, credObj.optString("username", ""), credObj.optString("password", ""));
            }
            if (token.isEmpty()) return;

            SimpleResp resp = httpGet(baseUrl + "/api/v2/contest?pageIndex=1&pageSize=30", null, "Bearer " + token);
            if (resp.status == 401 && credObj != null) {
                token = loginDotOj(baseUrl, credObj.optString("username", ""), credObj.optString("password", ""));
                if (!token.isEmpty()) {
                    resp = httpGet(baseUrl + "/api/v2/contest?pageIndex=1&pageSize=30", null, "Bearer " + token);
                }
            }
            if (resp.status < 200 || resp.status >= 300) return;

            JSONObject json = new JSONObject(resp.body);
            JSONArray items = json.optJSONArray("items");
            if (items == null) return;

            for (int i = 0; i < items.length(); i++) {
                JSONObject c = items.getJSONObject(i);
                long id = c.optLong("id", 0);
                if (id <= 0) continue;
                int solved = c.optInt("solvedCount", 0);
                int total = c.optInt("problemCount", 0);
                if (total > 0 && solved >= total) continue;
                String title = c.optString("title", "OJ 作业");
                String dl = shortDeadline(c.optString("endTime", ""));
                out.add(new FoundItem(platformId + ":" + id, platformId, displayName, title, dl, false));
            }
        } catch (Exception ignored) {
        }
    }

    private String loginDotOj(String baseUrl, String username, String password) {
        if (username.isEmpty() || password.isEmpty()) return "";
        HttpURLConnection conn = null;
        try {
            URL url = new URL(baseUrl + "/api/v2/auth/login");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("Accept", "application/json");
            JSONObject body = new JSONObject();
            body.put("username", username);
            body.put("password", password);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }
            if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                String text = readStream(conn.getInputStream());
                JSONObject res = new JSONObject(text);
                return res.optString("token", "");
            }
        } catch (Exception ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
        return "";
    }

    private int pollAms(String cookie, List<FoundItem> out) {
        try {
            SimpleResp resp = httpGet("https://ams.nju.edu.cn/work1/tc_homework/my_homework_list.htm", cookie, null);
            if (resp.status == 401 || resp.isSsoRedirect || resp.body.contains("authserver.nju.edu.cn")) {
                return 401;
            }
            if (resp.status < 200 || resp.status >= 300) return resp.status;

            // Lightweight scan for homeworkId links in AMS table
            Pattern p = Pattern.compile("(?:doHomework|editHomework|viewHomework)\\(['\"]?(\\d+)['\"]?\\)");
            Matcher m = p.matcher(resp.body);
            Set<String> seen = new HashSet<>();
            while (m.find()) {
                String hid = m.group(1);
                if (seen.add(hid)) {
                    out.add(new FoundItem("ams:" + hid, "ams", "作业提交系统 (AMS)", "AMS 作业 #" + hid, "", false));
                }
            }
            return 200;
        } catch (Exception e) {
            return 500;
        }
    }

    private int checkChaoxingAuth(String cookie) {
        try {
            SimpleResp resp = httpGet("https://i.chaoxing.com/base", cookie, null);
            if (resp.status == 401 || resp.isSsoRedirect || (resp.body.contains("passport2.chaoxing.com") && !resp.body.contains("个人空间"))) {
                return 401;
            }
            return 200;
        } catch (Exception e) {
            return 500;
        }
    }

    private static String buildCookieHeader(JSONObject sessionObj) {
        if (sessionObj == null) return "";
        JSONArray cookies = sessionObj.optJSONArray("cookies");
        if (cookies == null || cookies.length() == 0) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < cookies.length(); i++) {
            JSONObject c = cookies.optJSONObject(i);
            if (c == null) continue;
            String name = c.optString("name", "");
            String val = c.optString("value", "");
            if (!name.isEmpty()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(name).append('=').append(val);
            }
        }
        return sb.toString();
    }

    private static boolean isInQuietHours(JSONObject settings) {
        if (!settings.optBoolean("quietHoursEnabled", true)) return false;
        int startMin = settings.optInt("quietStartHour", 23) * 60;
        int endMin = settings.optInt("quietEndHour", 7) * 60 + settings.optInt("quietEndMinute", 30);
        Calendar cal = Calendar.getInstance();
        int curMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        if (startMin > endMin) {
            return curMin >= startMin || curMin < endMin;
        }
        return curMin >= startMin && curMin < endMin;
    }

    private static String shortDeadline(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        String clean = raw.replace('T', ' ').replace("Z", "");
        return clean.length() > 16 ? clean.substring(5, 16) : clean;
    }

    private static void ensureChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.createNotificationChannel(new NotificationChannel(
                CHANNEL_NEW, "新作业发布提醒", NotificationManager.IMPORTANCE_HIGH
        ));
        nm.createNotificationChannel(new NotificationChannel(
                CHANNEL_AUTH, "平台登录态过期提醒", NotificationManager.IMPORTANCE_DEFAULT
        ));
    }

    private static void postNotification(Context ctx, String channelId, int id, String title, String body) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                return;
            }
        }
        Intent launch = new Intent(ctx, MainActivity.class);
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(
                ctx, id, launch,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
                .setSmallIcon(R.drawable.ic_stat_notify)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pi);

        NotificationManagerCompat.from(ctx).notify(id, builder.build());
    }

    private static class SimpleResp {
        final int status;
        final String body;
        final boolean isSsoRedirect;

        SimpleResp(int status, String body, boolean isSsoRedirect) {
            this.status = status;
            this.body = body;
            this.isSsoRedirect = isSsoRedirect;
        }
    }

    private static SimpleResp httpGet(String urlStr, String cookie, String authHeader) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(urlStr);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestProperty("User-Agent", USER_AGENT);
            conn.setRequestProperty("Accept", "application/json, text/html, */*");
            if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
            if (authHeader != null && !authHeader.isEmpty()) conn.setRequestProperty("Authorization", authHeader);

            int status = conn.getResponseCode();
            if (status >= 300 && status < 400) {
                String loc = conn.getHeaderField("Location");
                boolean sso = loc != null && (loc.contains("authserver.nju.edu.cn")
                        || loc.contains("lms-identity.nju.edu.cn")
                        || loc.contains("passport2.chaoxing.com"));
                return new SimpleResp(status, "", sso);
            }
            String body = readStream(status >= 400 ? conn.getErrorStream() : conn.getInputStream());
            return new SimpleResp(status, body, false);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readStream(InputStream is) throws Exception {
        if (is == null) return "";
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        try {
            while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
        } finally {
            try {
                is.close();
            } catch (Exception ignored) {
            }
        }
        return new String(baos.toByteArray(), StandardCharsets.UTF_8);
    }
}
