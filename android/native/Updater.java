package io.github.washls.tideledger;

import android.app.Activity;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.provider.Settings;
import android.webkit.CookieManager;
import org.json.*;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.net.ssl.HttpsURLConnection;

final class Updater {
    static final int SOURCES = 47, PICK = 48;
    interface Listener {void status(String stage, String label);}
    private final Activity activity;
    private final Listener listener;
    private final ExecutorService worker;
    private final AtomicBoolean running = new AtomicBoolean();
    private volatile boolean stopped;
    private volatile HttpsURLConnection network;
    private String remoteVersion, remoteUrl, remoteHash, verified;
    private long remoteSize;

    Updater(Activity activity, Listener listener, ExecutorService worker) {
        this.activity=activity;
        this.listener=listener;
        this.worker=worker;
        // An interrupted update is never silently installed at next launch.
        ApkProvider.apk(activity).delete();
    }
    private void status(String stage,String label){if(!stopped)listener.status(stage,label);}
    private static final class Problem extends IOException {Problem(String message){super(message);}}
    private interface Job {void run() throws Exception;}
    private void run(Job job) {
        if(stopped || !running.compareAndSet(false,true))return;
        worker.execute(()->{
            try {job.run();}
            catch(Problem e){status("error",e.getMessage());}
            catch(Exception e){status("error","操作未完成，请检查网络和可用空间，或选择本地 APK。");}
            finally {running.set(false);}
        });
    }
    private HttpsURLConnection open(String address, boolean asset) throws Exception {
        URL url=new URL(address);
        for(int n=0;n<4;n++){
            if(stopped)throw new InterruptedIOException();
            HttpsURLConnection http=(HttpsURLConnection)url.openConnection();
            network=http;
            http.setUseCaches(false);
            http.setInstanceFollowRedirects(false);
            http.setRequestProperty("User-Agent","TideLedger-Android");
            http.setRequestProperty("Accept",asset?"application/octet-stream":"application/vnd.github+json");
            http.setRequestProperty("Accept-Encoding","identity");
            http.setConnectTimeout(12000);
            http.setReadTimeout(25000);
            try {
                int code=http.getResponseCode();
                if(code==200)return http;
                if(!asset || !(code==301||code==302||code==303||code==307||code==308))
                    throw new Problem("无法访问 GitHub 发布页，请稍后重试或选择本地 APK。");
                url=new URL(url,http.getHeaderField("Location"));
                if(!ReleaseRules.redirect(url))throw new Problem("下载地址异常，已停止更新。");
            } catch(Exception e){http.disconnect();throw e;}
            http.disconnect();
        }
        throw new IOException();
    }
    private PackageInfo installed() throws Exception {
        return activity.getPackageManager().getPackageInfo(activity.getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
    }
    void check() {
        run(()->{
            status("checking","正在检查 GitHub Releases…");
            remoteVersion=null;
            HttpsURLConnection http=open(ReleaseRules.API,false);
            ByteArrayOutputStream out=new ByteArrayOutputStream();
            try(InputStream in=http.getInputStream()){
                byte[] buffer=new byte[8192];int n;
                while((n=in.read(buffer))!=-1){
                    if(out.size()+n>1024*1024)throw new IOException();
                    out.write(buffer,0,n);
                }
            }finally{http.disconnect();network=null;}
            JSONObject release=new JSONObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
            String current=installed().versionName, tag=release.getString("tag_name");
            JSONArray assets=release.getJSONArray("assets");
            boolean apk=false;
            for(int i=0;i<assets.length();i++){
                JSONObject item=assets.getJSONObject(i);
                String name=item.optString("name");
                String url=item.optString("browser_download_url"), hash=item.optString("digest");
                long size=item.optLong("size");
                String v=ReleaseRules.assetVersion(tag,name,url,hash,size);
                if(v==null)continue;
                apk=true;
                if(!ReleaseRules.newer(v,remoteVersion==null?current:remoteVersion))continue;
                remoteUrl=url;remoteVersion=v;remoteHash=hash.substring(7);remoteSize=size;
            }
            if(!apk)throw new Problem("发布页没有可校验的安卓安装包。");
            if(remoteVersion==null) status("current","当前版本已是最新或高于公开版本。");
            else status("available",remoteVersion+" · "+((remoteSize+1048575)/1048576)+" MB");
        });
    }
    void download(){
        run(()->{
            if(remoteVersion==null)throw new Problem("请重新检查更新。");
            status("working","正在连接下载服务…");
            HttpsURLConnection http=open(remoteUrl,true);
            try {stage(http.getInputStream(),true);}
            finally {http.disconnect();network=null;}
        });
    }
    void local(Uri file) {
        run(()->{
            status("working","正在读取本地安装包…");
            stage(activity.getContentResolver().openInputStream(file),false);
        });
    }
    private void stage(InputStream input,boolean remote) throws Exception {
        verified=null;
        File temp=new File(activity.getCacheDir(),"pending-update.apk");
        try(InputStream in=input){
            MessageDigest sha=MessageDigest.getInstance("SHA-256");
            try(FileOutputStream out=new FileOutputStream(temp)){
                byte[] b=new byte[65536];int n, total=0, last=-1;
                while((n=in.read(b))!=-1){
                    if(stopped)throw new InterruptedIOException();
                    total+=n;
                    if(total>ReleaseRules.LIMIT || (remote && total>remoteSize))throw new Problem("安装包大小异常。");
                    sha.update(b,0,n);out.write(b,0,n);
                    int progress=remote?(int)(total*100L/remoteSize):0;
                    if(remote && progress>=last+2){last=progress;status("working","正在下载 · "+progress+"%");}
                }
                if(remote&&total!=remoteSize)throw new Problem("下载不完整，请重试。");
            }
            if(remote) {
                StringBuilder hex=new StringBuilder();
                for(byte x:sha.digest())hex.append(String.format(java.util.Locale.ROOT,"%02x",x&255));
                if(!remoteHash.equalsIgnoreCase(hex.toString()))throw new Problem("安装包校验失败，已停止更新。");
            }
            status("working","正在核对签名与版本…");
            String name=validate(temp);
            if(remote && !remoteVersion.equals(name))throw new Problem("版本信息与发布页不一致。");
            if(stopped || !temp.renameTo(ApkProvider.apk(activity)))throw new IOException();
            verified=name;
            status("ready",name);
        } finally {temp.delete();}
    }
    private String validate(File file) throws Exception {
        PackageInfo current=installed();
        PackageInfo next=activity.getPackageManager().getPackageArchiveInfo(file.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
        if(next==null || !current.packageName.equals(next.packageName))
            throw new Problem("请选择潮迹的完整 APK 安装包。");
        if(next.signingInfo==null || current.signingInfo==null ||
            !Arrays.equals(current.signingInfo.getApkContentsSigners(),next.signingInfo.getApkContentsSigners()))
            throw new Problem("签名与已安装的潮迹不同，已阻止更新。请保留原应用。");
        if(next.getLongVersionCode()<=current.getLongVersionCode() ||
            !ReleaseRules.newer(next.versionName==null?"":next.versionName,current.versionName))
            throw new Problem("安装包版本不高于当前版本，已保留原应用。");
        return next.versionName;
    }
    void install(boolean afterSettings) {
        if(stopped || running.get() || verified==null){status("error","请重新选择安装包。");return;}
        try{
            if(!activity.getPackageManager().canRequestPackageInstalls()){
                if(afterSettings){status("ready",verified);return;}
                activity.startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:"+activity.getPackageName())),SOURCES);
                return;
            }
            if(!ApkProvider.apk(activity).isFile())throw new IOException();
            // Only persist the WebView's own cookies. Do not export or replace its profile.
            CookieManager.getInstance().flush();
            Intent install=new Intent(Intent.ACTION_VIEW)
                .setDataAndType(ApkProvider.uri(activity),ApkProvider.TYPE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.startActivity(install);
        }catch(Exception e){status("error","无法打开系统安装界面，请检查安装权限或使用文件管理器安装。");}
    }
    void close(){
        stopped=true;
        HttpsURLConnection active=network;
        if(active!=null)worker.execute(active::disconnect);
    }
}
