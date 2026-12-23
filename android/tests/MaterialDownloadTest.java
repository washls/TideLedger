package io.github.washls.tideledger;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

// Optional host-JVM check of the same downloader compiled into the APK.
public final class MaterialDownloadTest {
    private static String field(String text,String name,String format) {
        Matcher m=Pattern.compile("\""+name+"\"\\s*:\\s*\"?("+format+")").matcher(text);
        if(!m.find())throw new AssertionError("Missing "+name);
        return m.group(1);
    }
    public static void main(String[] args) throws Exception {
        MaterialDownload source=new MaterialDownload();
        for(String key:new String[]{"http://example.invalid/", "../resource-pack.zip", "resources-bad/resource-pack.zip"}){
            try{source.download(key,"0-20");throw new AssertionError("Unexpected path");}
            catch(IOException expected){}
        }
        if(args.length==0){System.out.println("Material download path checks passed");return;}
        for(int i=0;;i++){
            try{
                String text=new String(source.download("manifest",""),StandardCharsets.UTF_8);
                // This Java-only test probes the transport. The shared WebCrypto verifier authenticates the payload.
                text=text.replace("\\\"", "\"");
                String archive=field(text,"archive","[0-9a-f]{64}");
                String sha=field(text,"catalog","[0-9a-f]{64}");
                int bytes=Integer.parseInt(field(text,"size","[0-9]+"));
                String key="tide-materials-v1/tide-"+archive+".zip";
                byte[] end=source.download(key,(bytes-22)+"-"+(bytes-1));
                if(end.length!=22||end[0]!=80||end[1]!=75||end[2]!=5||end[3]!=6)throw new AssertionError("ZIP tail");
                System.out.println("PASS Android Java transport: catalog="+sha+" ZIP="+bytes+" range="+end.length);
                return;
            }catch(IOException e){
                if(i>=1)throw new IOException("Remote material check: "+e.getClass().getSimpleName());
                Thread.sleep(600);
            }
        }
    }
}
