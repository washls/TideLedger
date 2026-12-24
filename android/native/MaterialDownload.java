package io.github.washls.tideledger;

import java.io.*;
import java.net.URL;
import javax.net.ssl.HttpsURLConnection;

final class MaterialDownload {
    private static final int MB=1024*1024;
    private static final String REPO="https://github.com/washls/TideLedger/releases/download/";
    private static final String CHANNEL="tide-materials-v2/";
    private static final String PACK=CHANNEL+"tide-(?:delta-)?[0-9a-f]{64}\\.zip";
    private static final String MANIFEST=REPO+CHANNEL+"tide-manifest.json";
    private volatile HttpsURLConnection network;
    void cancel(){HttpsURLConnection c=network;if(c!=null)c.disconnect();}
    static void require(boolean condition)throws IOException{
        if(!condition)throw new IOException("Invalid resource");
    }
    static byte[] bytes(InputStream input,int limit)throws IOException{
        try(InputStream in=input;ByteArrayOutputStream out=new ByteArrayOutputStream()){
            byte[] buffer=new byte[16384];
            int n;
            while((n=in.read(buffer))!=-1){
                require(!Thread.currentThread().isInterrupted() && out.size()+n<=limit);
                out.write(buffer,0,n);
            }
            return out.toByteArray();
        }
    }
    static URL sourceURL(String key)throws IOException{
        if("manifest".equals(key))return new URL(MANIFEST);
        require(key.matches(PACK));
        return new URL(REPO+key);
    }
    static boolean allowed(URL url){
        String host=url.getHost(),href=url.toString();
        return "https".equals(url.getProtocol())&&url.getUserInfo()==null&&url.getPort()==-1&&url.getRef()==null&&
            (href.equals(MANIFEST)||(href.startsWith(REPO)&&href.substring(REPO.length()).matches(PACK))||
                "release-assets.githubusercontent.com".equals(host)||"objects.githubusercontent.com".equals(host));
    }
    byte[] download(String key,String range)throws IOException{
        URL url=sourceURL(key);
        boolean manifest=key.equals("manifest");
        require(!manifest||range.isEmpty());
        int max=65536;
        if(!manifest){
            require(range.matches("[0-9]{1,8}-[0-9]{1,8}"));
            String[] pair=range.split("-");
            int start=Integer.parseInt(pair[0]),end=Integer.parseInt(pair[1]);
            max=end-start+1;
            require(max>0&&max<=3*MB&&end<64*MB);
        }
        for(int step=0;step<5;step++){
            require(allowed(url));
            HttpsURLConnection conn=(HttpsURLConnection)url.openConnection();
            network=conn;
            try{
                conn.setInstanceFollowRedirects(false);
                conn.setUseCaches(false);
                conn.setConnectTimeout(9000);
                conn.setReadTimeout(13000);
                conn.setRequestProperty("Accept-Encoding","identity");
                conn.setRequestProperty("User-Agent","TideLedger-Materials");
                if(!manifest)conn.setRequestProperty("Range","bytes="+range);
                int status=conn.getResponseCode();
                if(status==301||status==302||status==303||status==307||status==308){
                    String redirect=conn.getHeaderField("Location");
                    require(redirect!=null);
                    url=new URL(url,redirect);
                    continue;
                }
                String cr=conn.getHeaderField("Content-Range");
                require(manifest ? status==200 :
                    (status==206&&cr!=null&&cr.startsWith("bytes "+range+"/")) ||
                    (status==200&&key.contains("-delta-")&&range.startsWith("0-")));
                require(conn.getContentLengthLong()<=max);
                byte[] b=bytes(conn.getInputStream(),max);
                require(manifest||b.length==max);
                return b;
            } finally {network=null;conn.disconnect();}
        }
        throw new IOException("Redirects");
    }
}
