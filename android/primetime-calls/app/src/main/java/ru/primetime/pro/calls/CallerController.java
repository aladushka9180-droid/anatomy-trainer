package ru.primetime.pro.calls;

import android.Manifest;
import android.app.*;
import android.app.role.RoleManager;
import android.content.*;
import android.content.pm.PackageManager;
import android.os.*;
import android.webkit.WebView;
import android.widget.Toast;
import java.io.*;
import java.util.Scanner;
import org.json.*;

final class CallerController {
    private static final String[] KEYS = {"enabled","next","last","tags","visits","missed","keep","notes","debt","contacts"};
    private static final String[] LABELS = {"Включить определитель","Ближайшая запись","Последний визит",
        "Метки","Число визитов","Неявки","Оставлять действия на 10 минут","Личные заметки","Долг","Запросить доступ к контактам"};
    private final Activity host;
    private final WebView web;
    private final SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable tick = this::poll;
    private String script = "";
    private Intent pending;
    private long checkedGeneration = -1;
    private long refresh;
    private int generation;
    private boolean active;

    CallerController(Activity host, WebView web) {
        this.host=host;
        this.web=web;
        prefs=CallerService.prefs(host);
        try (Scanner scanner = new Scanner(host.getAssets().open("caller.js"),"UTF-8")) {
            script = scanner.useDelimiter("\\A").next();
        } catch (IOException ignored) { }
    }

    void resume(Intent intent) {
        if (Build.VERSION.SDK_INT < 29 || script.isEmpty()) return;
        active=true;
        generation++;
        if (intent != null && intent.hasExtra("callerToken")) pending=intent;
        refresh=0;
        handler.removeCallbacks(tick);
        handler.post(tick);
    }

    void pause() {
        active=false;
        generation++;
        handler.removeCallbacks(tick);
    }

    private boolean provider() {
        String url=web.getUrl();
        return url!=null && CallLogPolicy.START_URL.equals(url.split("[?#]",2)[0]);
    }

    private void poll() {
        if (!active || Build.VERSION.SDK_INT < 29) return;
        handler.postDelayed(tick,1200);
        if (checkedGeneration == generation) return;
        if (!provider()) {
            if (web.getUrl()!=null && web.getProgress()==100) CallerService.clear(host);
            return;
        }
        RoleManager role=host.getSystemService(RoleManager.class);
        boolean enabled=prefs.getBoolean("enabled",false) && role!=null &&
            role.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING) && role.isRoleHeld(RoleManager.ROLE_CALL_SCREENING);
        if (!enabled && prefs.contains("scope")) CallerService.clear(host);
        int version=generation;
        JSONObject opts=new JSONObject();
        JSONObject action=null;
        try {
            for (String key:KEYS) opts.put(key,prefs.getBoolean(key,false));
            opts.put("enabled",enabled).put("refresh",System.currentTimeMillis()>=refresh);
            if (enabled && pending!=null && prefs.contains("token") &&
                prefs.getString("token","").equals(pending.getStringExtra("callerToken")) &&
                Math.min(prefs.getLong("until",0),prefs.getLong("actionUntil",0))>System.currentTimeMillis()) {
                action=new JSONObject().put("phone",pending.getStringExtra("callerNumber"))
                    .put("book",pending.getBooleanExtra("callerBook",false)).put("scope",prefs.getString("scope",""));
            }
        } catch (JSONException ignored) { return; }
        checkedGeneration = version;
        web.evaluateJavascript("("+script+")("+opts+","+action+")", raw -> {
            if (version == checkedGeneration) checkedGeneration = -1;
            if (!active || version!=generation || !provider()) return;
            try {
                JSONObject data=new JSONObject(raw);
                if (data.optBoolean("blocked")) {
                    pending=null;
                    host.setIntent(new Intent());
                }
                if (data.optBoolean("handled")) {
                    pending=null;
                    prefs.edit().remove("token").apply();
                    host.getSystemService(NotificationManager.class).cancel(CallerService.ID);
                }
                if (enabled) {
                    String scope=data.getString("scope");
                    if (!scope.equals(prefs.getString("scope",""))) {
                        CallerService.clear(host);
                        refresh=0;
                    }
                    if (data.has("rows")) {
                        long now=System.currentTimeMillis();
                        prefs.edit().putString("scope",scope).putLong("until",Math.min(now+3600000L,data.getLong("until")))
                            .putString("rows",data.getJSONObject("rows").toString()).apply();
                        refresh=now+30000;
                    }
                }
                if (data.optBoolean("settings")) settings();
            } catch (JSONException | NullPointerException ignored) {
                if (web.getProgress()==100 && prefs.contains("scope")) CallerService.clear(host);
                refresh=0;
            }
        });
    }

    private void settings() {
        boolean[] flags=new boolean[KEYS.length];
        for (int i=0;i<flags.length;i++) flags[i]=prefs.getBoolean(KEYS[i],i>0 && i<7);
        new AlertDialog.Builder(host).setTitle("Определитель клиентов")
            .setMultiChoiceItems(LABELS,flags,(d,i,b)->flags[i]=b)
            .setNegativeButton("Отмена",null)
            .setPositiveButton("Далее",(d,w)->{
                if (!flags[0]) { save(flags); return; }
                new AlertDialog.Builder(host).setTitle("Eldion Pro")
                    .setMessage("Android предложит выбрать Eldion Pro вместо текущего определителя. Данные клиентов сохраняются на устройстве. Уведомления видны на разблокированном экране. Для сохранённых номеров нужен доступ к контактам. Отозвать его можно в настройках Android. При отключении смените определитель в настройках Android.")
                    .setNegativeButton("Отмена",null).setPositiveButton("Включить",(dialog,button)->save(flags)).show();
            }).show();
    }

    private void save(boolean[] flags) {
        if (Build.VERSION.SDK_INT<29) return;
        generation++;
        CallerService.clear(host);
        SharedPreferences.Editor editor=prefs.edit();
        for (int i=0;i<flags.length;i++) editor.putBoolean(KEYS[i],flags[i]);
        editor.apply();
        refresh=0;
        if (!flags[0]) return;
        RoleManager role=host.getSystemService(RoleManager.class);
        if (role==null || !role.isRoleAvailable(RoleManager.ROLE_CALL_SCREENING)) {
            Toast.makeText(host,"Определитель недоступен на этом устройстве",Toast.LENGTH_LONG).show();
        } else if (!role.isRoleHeld(RoleManager.ROLE_CALL_SCREENING)) {
            host.startActivityForResult(role.createRequestRoleIntent(RoleManager.ROLE_CALL_SCREENING),843);
        } else permissions();
    }

    void permissions() {
        java.util.ArrayList<String> list=new java.util.ArrayList<>();
        if (Build.VERSION.SDK_INT>=33 && host.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)
            list.add(Manifest.permission.POST_NOTIFICATIONS);
        if (prefs.getBoolean("contacts",false) && host.checkSelfPermission(Manifest.permission.READ_CONTACTS)!=PackageManager.PERMISSION_GRANTED)
            list.add(Manifest.permission.READ_CONTACTS);
        if (!list.isEmpty()) host.requestPermissions(list.toArray(new String[0]),844);
    }
}
