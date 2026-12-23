package io.github.washls.tideledger;

import java.net.URL;

public final class ReleaseRulesTest {
    static int count;
    static void require(boolean ok) {
        if (!ok) throw new AssertionError("update rule "+(count+1)+" failed");
        count++;
    }
    static String parse(String tag,String name,String hash,long size) {
        return ReleaseRules.assetVersion(tag,name,ReleaseRules.BASE+tag+"/"+name,hash,size);
    }
    public static void main(String[] args) throws Exception {
        String tag="v1.0.4", name="TideLedger-v1.0.4-Android.apk";
        String hash="sha256:"+"a".repeat(64);
        String v=parse(tag,name,hash,20000000);
        String stable=parse("v1.1.0","TideLedger-v1.1.0-Android.apk",hash,20000000);
        require("1.1.0".equals(stable));
        require(ReleaseRules.newer(stable,"1.0.7"));
        require(ReleaseRules.newer(stable,"1.0.0-preview.3"));
        require(!ReleaseRules.newer(stable,"1.1.0"));
        require("1.0.4".equals(v));
        require(ReleaseRules.newer(v,"1.0.0-preview.5"));
        require(ReleaseRules.newer(v,"1.0.4-preview.9"));
        require(!ReleaseRules.newer(v,v));
        require(!ReleaseRules.newer("1.0.0-preview.5",v));
        require(ReleaseRules.newer("1.0.0-preview.10","1.0.0-preview.5"));
        require(ReleaseRules.newer("1.0.0","1.0.0-preview.5"));
        require(!ReleaseRules.newer("invalid",v));
        require(ReleaseRules.newer(parse("v1.0.5","TideLedger-v1.0.5-Android.apk",hash,100),v));
        require(ReleaseRules.newer(parse("v1.0.10","TideLedger-v1.0.10-Android.apk",hash,100),v));
        require("1.0.0-preview.3".equals(parse("v1.0.2","TideLedger-Android-1.0.0-preview.3.apk",hash,100)));
        require(v.equals(parse(tag,"TideLedger-Android-1.0.4.apk",hash,100)));
        require(parse("v1.0.5",name,hash,100)==null);
        require(parse(tag,"TideLedger-Android-1.0.8.apk",hash,100)==null);
        require(parse(tag,"TideLedger-v1.0.4-Windows-x64.zip",hash,100)==null);
        require(parse(tag,"TideLedger-Android-.apk",hash,100)==null);
        require(parse(tag,name+".sha256",hash,100)==null);
        require(parse(tag,name,"",20000000)==null);
        require(parse(tag,name,hash,0)==null);
        require(parse(tag,name,hash,ReleaseRules.LIMIT+1)==null);
        String url=ReleaseRules.BASE+tag+"/"+name;
        require(ReleaseRules.assetVersion(tag,name,url.replace("washls","other"),hash,100)==null);
        require(ReleaseRules.assetVersion(tag,name,url+"?foo",hash,100)==null);
        require(ReleaseRules.redirect(new URL("https://release-assets.githubusercontent.com/x")));
        require(!ReleaseRules.redirect(new URL("https://release-assets.githubusercontent.com.example.org/x")));
        require(!ReleaseRules.redirect(new URL("http://objects.githubusercontent.com/x")));
        require(!ReleaseRules.redirect(new URL("https://test@objects.githubusercontent.com/x")));
        if(args.length==5) {
            String actual=ReleaseRules.assetVersion(args[0], args[2].substring(args[2].lastIndexOf('/')+1),
                args[2],args[3],Long.parseLong(args[4]));
            require(args[1].equals(actual));
            System.out.println("Release metadata accepted");
        }
        System.out.println("PASS "+count+" Android update policy checks");
    }
}
