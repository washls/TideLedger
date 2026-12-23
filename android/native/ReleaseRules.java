package io.github.washls.tideledger;

import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Network and version checks also run in host-side tests without Android. */
final class ReleaseRules {
    static final String API = "https://api.github.com/repos/washls/TideLedger/releases/latest";
    static final String BASE = "https://github.com/washls/TideLedger/releases/download/";
    static final int LIMIT = 128 * 1024 * 1024;
    private static final Pattern VERSION = Pattern.compile(
        "(\\d{1,6})\\.(\\d{1,6})\\.(\\d{1,6})(?:-preview\\.(\\d{1,6}))?");

    static boolean newer(String candidate, String current) {
        Matcher a = VERSION.matcher(candidate), b = VERSION.matcher(current);
        if (!a.matches() || !b.matches()) return false;
        for (int i=1; i<=4; i++) {
            int x = a.group(i)==null ? Integer.MAX_VALUE : Integer.parseInt(a.group(i));
            int y = b.group(i)==null ? Integer.MAX_VALUE : Integer.parseInt(b.group(i));
            if (x!=y) return x>y;
        }
        return false;
    }

    // New releases share the desktop tag. Legacy Android previews used
    // independent version numbers, e.g. preview.3 under the v1.0.2 tag.
    static String assetVersion(String tag, String name, String url, String digest, long size) {
        if(!tag.matches("v?[0-9]{1,6}\\.[0-9]{1,6}\\.[0-9]{1,6}")
            || !url.equals(BASE+tag+"/"+name) || !digest.matches("sha256:[a-fA-F0-9]{64}")
            || size<=0 || size>LIMIT) return null;

        String release=tag.startsWith("v") ? tag.substring(1) : tag;
        if(name.equals("TideLedger-v"+release+"-Android.apk")) return release;
        String legacy="TideLedger-Android-";
        if(!name.startsWith(legacy) || !name.endsWith(".apk")) return null;
        String version=name.substring(legacy.length(),name.length()-4);
        Matcher match=VERSION.matcher(version);
        if(!match.matches()) return null;
        return match.group(4)!=null || release.equals(version) ? version : null;
    }

    static boolean redirect(URL url) {
        return "https".equals(url.getProtocol()) && url.getPort()==-1 && url.getUserInfo()==null
            && ("release-assets.githubusercontent.com".equals(url.getHost())
                || "objects.githubusercontent.com".equals(url.getHost())
                || "github-releases.githubusercontent.com".equals(url.getHost()));
    }
}
