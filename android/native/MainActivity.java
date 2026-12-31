package io.github.washls.tideledger;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.AtomicFile;
import android.util.Base64;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

public final class MainActivity extends Activity {
    private static final String GITHUB_PROFILE = "https://github.com/washls";
    private static final String HOME = "https://appassets.androidplatform.net/index.html";
    private static final String CLOUD = "https://mc.kurogames.com/cloud/index.html#/";
    private static final String API = "https://gmserver-api.aki-game2.com/gacha/record/query";
    private static final int READ=41, WRITE=42, MB=1024*1024;
    private final Handler handler=new Handler(Looper.getMainLooper());
    private final ExecutorService worker=Executors.newFixedThreadPool(2);
    private final ExecutorService materialWorker=Executors.newSingleThreadExecutor();
    private MaterialFiles materials;
    private volatile HttpsURLConnection connection;
    private WebView local, cloud;
    private CloudSessions sessions;
    private CloudProfiles.Attempt login;
    private CookieManager cloudCookies;
    private FrameLayout root;
    private LinearLayout browser;
    private TextView note;
    private AtomicFile archive;
    private Updater updater;
    private ValueCallback<Uri[]> chooseImage;
    private static final int PHOTO=49;
    private android.animation.ValueAnimator barFade;
    private int barColor=Color.parseColor("#191d24");
    private byte[] exporting;
    private String actions;
    private boolean day=false,recordStep=false;
    private long began,lastTry;
    private int attempts;
    private int dp(int n){return Math.round(getResources().getDisplayMetrics().density*n);}
    private boolean alive(){return !isDestroyed()&&!isFinishing();}
    private static byte[] read(InputStream input,int limit)throws IOException{
        try(InputStream in=input; ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buf=new byte[16384]; int n;
            while((n=in.read(buf))!=-1){
                if(out.size()+n>limit)throw new IOException("Too large");
                out.write(buf,0,n);
            }
            return out.toByteArray();
        }
    }
    private static String quote(String text){return JSONObject.quote(text).replace("\u2028","\\u2028").replace("\u2029","\\u2029");}
    private void send(String kind,String message){
        handler.post(()->{if(alive())local.evaluateJavascript("window.mobileEvent("+quote(kind)+","+quote(message)+")",null);});
    }
    private void cloudEvent(String kind,String message,int attempt){
        handler.post(()->{if(alive())local.evaluateJavascript("window.mobileEvent("+quote(kind)+","+quote(message)+","+attempt+")",null);});
    }
    private void problem(String text){send("error",text);}
    private void palette(boolean light){
        day=light;
        int next=Color.parseColor(light?"#fffefa":"#191d24");
        if(barFade!=null)barFade.cancel();
        barFade=android.animation.ValueAnimator.ofArgb(barColor,next);
        barFade.setDuration(local==null?0:400);
        barFade.addUpdateListener(v->{
            barColor=(Integer)v.getAnimatedValue();
            root.setBackgroundColor(barColor);
            if(Build.VERSION.SDK_INT<35){
                getWindow().setStatusBarColor(barColor);
                getWindow().setNavigationBarColor(barColor);
            }
        });
        barFade.start();
        getWindow().getDecorView().setSystemUiVisibility(light?
          View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR:0);

    }
    @Override @SuppressLint("SetJavaScriptEnabled")
    public void onCreate(Bundle saved){
        super.onCreate(saved);
        archive=new AtomicFile(new File(getNoBackupFilesDir(),"ledger-v1.json"));
        root=new FrameLayout(this);
        setContentView(root);
        if(Build.VERSION.SDK_INT>=35)root.setOnApplyWindowInsetsListener((v,insets)->{
            android.graphics.Insets a=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
            v.setPadding(a.left,a.top,a.right,a.bottom);
            return WindowInsets.CONSUMED;
        });
        palette(false);
        try{actions=new String(read(getAssets().open("official.js"),256*1024),StandardCharsets.UTF_8);}
        catch(IOException e){finish();return;}
        materials=new MaterialFiles(this);
        local=new WebView(this);
        sessions=new CloudSessions(handler,getNoBackupFilesDir(),archive.getBaseFile().exists());
        root.addView(local,new FrameLayout.LayoutParams(-1,-1));
        WebSettings options=local.getSettings();
        options.setJavaScriptEnabled(true);
        options.setAllowContentAccess(false);
        options.setAllowFileAccess(false);
        options.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        local.setBackgroundColor(Color.parseColor("#101318"));
        local.setSaveEnabled(false);
        updater=new Updater(this,(stage,label)->send("update:"+stage,label),worker);
        local.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){
                if(view!=local||!HOME.equals(view.getUrl())||chooseImage!=null)return false;
                chooseImage=callback;
                Intent select=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/*").putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"image/png","image/webp","image/jpeg"});
                for(String accept:params.getAcceptTypes())if(accept.contains("zip")){
                    select.setType("application/zip").putExtra(Intent.EXTRA_MIME_TYPES,new String[]{"application/zip","application/x-zip-compressed","application/octet-stream"});
                }
                try{startActivityForResult(select,PHOTO);}
                catch(Exception e){chooseImage=null;callback.onReceiveValue(null);problem("无法打开文件选择器");}
                return true;
            }
        });
        local.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                if(req.isForMainFrame() && req.hasGesture() && GITHUB_PROFILE.equals(req.getUrl().toString())){
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(GITHUB_PROFILE))
                            .addCategory(Intent.CATEGORY_BROWSABLE));
                    } catch(android.content.ActivityNotFoundException | SecurityException e) {
                        Toast.makeText(MainActivity.this, "无法打开链接，请访问 "+GITHUB_PROFILE, Toast.LENGTH_LONG).show();
                    }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                Uri u=req.getUrl();
                String p=u.getPath();
                if("https".equals(u.getScheme())&&"appassets.androidplatform.net".equals(u.getEncodedAuthority())
                  &&"GET".equals(req.getMethod())&&p!=null&&p.matches("/(index\\.html|ui\\.(js|css)|icon\\.png|assets/(portraits|icons)/[0-9]+\\.webp)")){
                    String mime=p.endsWith(".js")?"application/javascript":p.endsWith(".css")?"text/css":
                      p.endsWith(".webp")?"image/webp":p.endsWith(".png")?"image/png":"text/html";
                    try{return new WebResourceResponse(mime,mime.startsWith("image/")?null:"UTF-8",getAssets().open("site"+p));}
                    catch(IOException ignored){}
                }
                return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",null,new ByteArrayInputStream(new byte[0]));
            }
        });
        // This bridge exists solely on the offline, packaged page. Never attach it to the login view.
        local.addJavascriptInterface(new Bridge(),"Tide");
        local.loadUrl(HOME);
    }
    public final class Bridge{
        @JavascriptInterface public void material(int id,String op,String key,String data){
            if(materialWorker.isShutdown())return;
            materialWorker.execute(()->{
                String reply=null;
                try{reply=materials.execute(op,key,data);}catch(Exception ignored){}
                final String result=reply==null?"null":quote(reply);
                handler.post(()->{if(alive())local.evaluateJavascript("window.materialReply("+id+","+result+")",null);});
            });
        }
        @JavascriptInterface public String cover(int page){
            if(page<0||page>2)return "";
            try{return new String(art(page).readFully(),StandardCharsets.UTF_8);}
            catch(IOException e){return "";}
        }
        private AtomicFile art(int page){
            return new AtomicFile(new File(getNoBackupFilesDir(),"cover-"+page));
        }
        @JavascriptInterface public boolean setCover(int page,String value){
            if(page<0||page>2||value==null||value.length()>4000000)return false;
            if(!value.isEmpty()&&!value.matches("[0-9]{1,15}")&&!value.startsWith("data:image/webp;base64,"))return false;
            AtomicFile target=art(page);
            FileOutputStream output=null;
            try{
                output=target.startWrite();
                output.write(value.getBytes(StandardCharsets.UTF_8));
                target.finishWrite(output);
                return true;
            }catch(IOException e){if(output!=null)target.failWrite(output);return false;}
        }
        @JavascriptInterface public void update(String action){
            handler.post(()->{
                if(!alive()||cloud!=null)return;
                if("check".equals(action))updater.check();
                else if("download".equals(action))updater.download();
                else if("install".equals(action))updater.install(false);
                else if("local".equals(action)){
                    Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(ApkProvider.TYPE);
                    try{startActivityForResult(pick,Updater.PICK);}
                    catch(Exception e){send("update:error","无法打开文件选择器。");}
                }
            });
        }
        @JavascriptInterface public String load(){
            synchronized(archive){
                try{return new String(archive.readFully(),StandardCharsets.UTF_8);}
                catch(FileNotFoundException e){return archive.getBaseFile().exists()?"!":"";}
                catch(IOException e){return "!";}
            }
        }
        @JavascriptInterface public boolean save(String text){
            synchronized(archive){
                FileOutputStream stream=null;
                try{
                    byte[] data=text.getBytes(StandardCharsets.UTF_8);
                    if(data.length>64*MB)return false;
                    stream=archive.startWrite();
                    stream.write(data);
                    stream.getFD().sync();
                    archive.finishWrite(stream);
                    return true;
                }catch(IOException e){
                    if(stream!=null)archive.failWrite(stream);
                    return false;
                }
            }
        }
        @JavascriptInterface public void systemTheme(boolean light){handler.post(()->palette(light));}
        @JavascriptInterface public boolean hasLogin(String uid){return sessions.hasLogin(uid);}
        @JavascriptInterface public void openCloud(String uid,boolean fresh,int id){
            try{
                CloudProfiles.Attempt attempt=sessions.start(id,uid,fresh);
                handler.post(()->{
                    if(!alive()||!sessions.current(attempt))return;
                    if(cloud!=null){cloudEvent("error","请先结束上一次同步。",id);return;}
                    openOfficial(attempt);
                });
            }catch(UnsupportedOperationException e){
                cloudEvent("error","当前系统 WebView 不支持独立登录。请更新 Android 系统 WebView，或粘贴目标账号的记录链接。原有登录已保留。",id);
            }catch(IllegalStateException e){
                cloudEvent("error","无法读取登录信息，请重试或粘贴记录链接。本机档案已保留。",id);
            }
        }
        @JavascriptInterface public boolean finishCloud(int id,String verifiedUid){
            return sessions.finish(id,verifiedUid);
        }
        @JavascriptInterface public void cancel(){
            handler.post(()->closeOfficial());
            HttpsURLConnection c=connection;
            if(c!=null)worker.execute(c::disconnect);
        }
        @JavascriptInterface public void exit(){handler.post(()->finish());}
        @JavascriptInterface public void query(int id,String json){
            if(json==null||json.length()>24000){problem("查询参数无效");return;}
            worker.execute(()->fetch(id,json));
        }
        @JavascriptInterface public void resetLogin(){
            handler.post(()->{
                closeOfficial();
                sessions.clearAll(local,ok->{
                    if(ok)send("ok","已清除潮迹内所有账号的官网登录状态");
                    else problem("部分登录状态未能清除，请更新系统 WebView 并重启潮迹后重试。本机档案已保留。");
                });
            });
        }
        @JavascriptInterface public void pick(){
            handler.post(()->{
                Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                try{startActivityForResult(intent,READ);}catch(Exception e){problem("无法打开系统文件选择器");}
            });
        }
        @JavascriptInterface public void write(String kind,String value){
            if(!"png".equals(kind)&&!"csv".equals(kind)&&!"json".equals(kind))return;
            final byte[] bytes;
            try{bytes="png".equals(kind)?Base64.decode(value,Base64.DEFAULT):value.getBytes(StandardCharsets.UTF_8);}
            catch(IllegalArgumentException e){problem("无法生成文件");return;}
            handler.post(()->{
                if(exporting!=null)return;
                exporting=bytes;
                String type="png".equals(kind)?"image/png":"csv".equals(kind)?"text/csv":"application/json";
                Intent intent=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(type);
                intent.putExtra(Intent.EXTRA_TITLE,"TideLedger-"+System.currentTimeMillis()+"."+kind);
                try{startActivityForResult(intent,WRITE);}catch(Exception e){exporting=null;problem("无法打开保存窗口");}
            });
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code==Updater.SOURCES){updater.install(true);return;}
        if(code==PHOTO||code==Updater.PICK){
            Uri uri=result==RESULT_OK && data!=null ? data.getData() : null;
            boolean valid=uri!=null&&"content".equals(uri.getScheme())
                && !getPackageName().concat(".updates").equals(uri.getAuthority());
            if(code==PHOTO){
                if(chooseImage!=null)chooseImage.onReceiveValue(valid?new Uri[]{uri}:null);
                chooseImage=null;
            }else if(valid)updater.local(uri);
            return;
        }
        if(code!=READ&&code!=WRITE)return;
        final byte[] out=exporting;exporting=null;
        if(result!=RESULT_OK||data==null||data.getData()==null)return;
        Uri file=data.getData();
        if(!"content".equals(file.getScheme())){problem("请选择本地文档");return;}
        worker.execute(()->{
            try{
                if(code==READ){
                    byte[] b=read(getContentResolver().openInputStream(file),24*MB);
                    send("file",new String(b,StandardCharsets.UTF_8));
                }else{
                    if(out==null){problem("保存已中断，请重新导出");return;}
                    try(OutputStream os=getContentResolver().openOutputStream(file,"wt")){os.write(out);}
                    send("ok","文件已保存");
                }
            }catch(Exception e){problem(code==READ?"无法读取文件，请确认备份不超过 24 MB":"文件保存失败，请检查可用空间");}
        });
    }
    private void fetch(int id,String body){
        HttpsURLConnection http=null;
        String result="";
        try{
            JSONObject p=new JSONObject(body);
            int pool=p.getInt("cardPoolType");
            if(pool<1||pool>13||!p.getString("playerId").matches("1[0-9]{5,13}")||
                p.getString("recordId").length()==0)throw new IOException();
            http=(HttpsURLConnection)new URL(API).openConnection();
            connection=http;
            http.setUseCaches(false);
            http.setInstanceFollowRedirects(false);
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setConnectTimeout(8000);
            http.setReadTimeout(8000);
            http.setRequestProperty("Content-Type","application/json");
            byte[] bytes=body.getBytes(StandardCharsets.UTF_8);
            http.setFixedLengthStreamingMode(bytes.length);
            try(OutputStream os=http.getOutputStream()){os.write(bytes);}
            if(http.getResponseCode()==200)result=new String(read(http.getInputStream(),10*MB),StandardCharsets.UTF_8);
        }catch(Exception ignored){}
        finally{
            if(http!=null)http.disconnect();
            if(connection==http)connection=null;
        }
        String data=result;
        handler.post(()->{if(alive())local.evaluateJavascript("window.tideReply("+id+","+quote(data)+")",null);});
    }
    private static boolean official(Uri url){
        return "https".equals(url.getScheme())&&"mc.kurogames.com".equals(url.getEncodedAuthority())
            &&url.getPath()!=null&&url.getPath().startsWith("/cloud/");
    }
    private static boolean history(Uri url){
        String host=url.getEncodedAuthority(),path=url.getPath();
        return "https".equals(url.getScheme())&&("aki-gm-resources.aki-game.com".equals(host)
            ||"aki-gm-resources.aki-game2.com".equals(host))
            &&("/aki/gacha/".equals(path)||"/aki/gacha/index.html".equals(path))
            &&url.toString().contains("record_id=")&&url.toString().contains("player_id=")&&url.toString().length()<16000;
    }
    private boolean capture(WebView from,Uri uri){
        if(!history(uri))return false;
        handler.post(()->{
            if(from!=cloud||!alive())return;
            CloudProfiles.Attempt attempt=login;
            boolean flushed=closeOfficial();
            if(!sessions.current(attempt))return;
            if(!flushed){
                cloudEvent("error","无法保存官网会话，请重试或粘贴记录链接。",attempt.id);
                return;
            }
            if(sessions.capture(attempt,uri.toString()))cloudEvent("history",uri.toString(),attempt.id);
            else cloudEvent("error","官网记录与所选账号不一致或链接无效，未写入记录。请核对档案，或点「同步其他账号」单独登录。",attempt.id);
        });
        return true;
    }
    private void reveal(WebView from){
        if(cloud!=from||browser==null)return;
        browser.setVisibility(View.VISIBLE);
        cloud.requestFocus();
    }
    private boolean closeOfficial(){
        if(cloud==null)return true;
        WebView view=cloud;
        cloud=null;
        root.removeView(browser);
        browser.removeView(view);
        browser=null;note=null;
        view.stopLoading();
        view.clearHistory();
        view.destroy();
        login=null;
        try{cloudCookies.flush();return true;}
        catch(RuntimeException e){return false;}
        finally{cloudCookies=null;}
    }
    private void cancelOfficial(){
        int id=login.id;
        closeOfficial();
        cloudEvent("cancel","",id);
    }
    private void checkPage(WebView from){
        if(!alive()||cloud!=from)return;
        long t=android.os.SystemClock.elapsedRealtime();
        if(t-began>8000 && browser.getVisibility()!=View.VISIBLE)reveal(from);
        String url=from.getUrl();
        if(url!=null&&official(Uri.parse(url))){
            boolean tryClick=attempts<3&&t-lastTry>6000;
            String code="(function(){"+actions+"\nreturn TideTools.visit("+tryClick+","+recordStep+");})()";
            from.evaluateJavascript(code,v->{
                if(cloud!=from||v==null)return;
                try{
                    Object value=new JSONTokener(v).nextValue();
                    if(!(value instanceof String))return;
                    String event=(String)value;
                    if(event.startsWith("https://")){capture(from,Uri.parse(event));return;}
                    if(event.equals("login")&&t-began>1800&&browser.getVisibility()!=View.VISIBLE)reveal(from);
                    if(event.equals("record")){
                        recordStep=true;lastTry=t;attempts++;
                        note.setText("正在打开唤取记录");
                    }
                    if(event.equals("waiting")&&t-lastTry>14000)recordStep=false;
                }catch(JSONException ignored){}
            });
        }
        handler.postDelayed(()->checkPage(from),850);
    }
    @SuppressLint("SetJavaScriptEnabled")
    private void openOfficial(CloudProfiles.Attempt attempt){
        if(!sessions.current(attempt))return;
        WebView view=new WebView(this);
        try{
            cloudCookies=sessions.attach(view,attempt);
            cloudCookies.setAcceptThirdPartyCookies(view,true);
        }catch(RuntimeException|LinkageError e){
            cloudCookies=null;
            view.destroy();
            cloudEvent("error","无法启用独立登录，请更新系统 WebView 后重试，或粘贴记录链接。",attempt.id);
            return;
        }
        login=attempt;
        cloud=view;
        recordStep=false;lastTry=0;attempts=0;began=android.os.SystemClock.elapsedRealtime();
        browser=new LinearLayout(this);
        browser.setOrientation(LinearLayout.VERTICAL);
        browser.setBackgroundColor(Color.rgb(25,29,36));
        LinearLayout toolbar=new LinearLayout(this);
        toolbar.setGravity(Gravity.CENTER_VERTICAL);
        note=new TextView(this);
        note.setTextColor(Color.WHITE);note.setTextSize(13);
        note.setText("云鸣潮 · mc.kurogames.com\n"+(attempt.fresh?"请登录要同步的账号":"登录后可点 工具 › 唤取记录"));
        note.setPadding(dp(10),dp(6),0,dp(6));
        toolbar.addView(note,new LinearLayout.LayoutParams(0,-2,1f));
        Button retry=new Button(this);retry.setText("重试");retry.setMinWidth(0);
        retry.setOnClickListener(v->{closeOfficial();openOfficial(attempt);});
        toolbar.addView(retry,new LinearLayout.LayoutParams(dp(64),-2));
        Button exit=new Button(this);exit.setText("取消");exit.setMinWidth(0);
        exit.setOnClickListener(v->cancelOfficial());
        toolbar.addView(exit,new LinearLayout.LayoutParams(dp(64),-2));
        browser.addView(toolbar,new LinearLayout.LayoutParams(-1,-2));
        view.setSaveEnabled(false);
        view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        WebSettings settings=view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        view.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onConsoleMessage(ConsoleMessage m){return true;}
        });
        view.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest req){
                Uri url=req.getUrl();
                if(capture(v,url))return true;
                if(req.isForMainFrame())return !official(url);
                return !"https".equals(url.getScheme())&&!"about".equals(url.getScheme());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest req){
                if(capture(v,req.getUrl()))return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
                return null;
            }
            @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){
                if(capture(v,Uri.parse(url)))return;
                if(!official(Uri.parse(url)))v.stopLoading();
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest req,WebResourceError error){
                if(v!=cloud||!req.isForMainFrame())return;
                note.setText("官网未能加载，请检查网络后重试");
                reveal(v);
            }
        });
        browser.addView(view,new LinearLayout.LayoutParams(-1,0,1));
        // Show a fresh login immediately. Only returning accounts need a silent check.
        browser.setVisibility(attempt.fresh?View.VISIBLE:View.INVISIBLE);
        root.addView(browser,new FrameLayout.LayoutParams(-1,-1));
        view.loadUrl(CLOUD);
        handler.postDelayed(()->checkPage(view),700);
    }
    @Override public void onBackPressed(){
        if(cloud!=null){cancelOfficial();return;}
        local.evaluateJavascript("typeof window.tideBack==='function'?(window.tideBack(),true):false",
            v->{if(!"true".equals(v))finish();});
    }
    @Override protected void onDestroy(){
        closeOfficial();
        if(updater!=null)updater.close();
        if(chooseImage!=null)chooseImage.onReceiveValue(null);
        if(barFade!=null)barFade.cancel();
        handler.removeCallbacksAndMessages(null);
        worker.shutdownNow();
        materialWorker.shutdownNow();
        if(materials!=null)materials.cancel();
        if(local!=null){root.removeView(local);local.removeJavascriptInterface("Tide");local.destroy();}
        exporting=null;
        super.onDestroy();
    }
}
