package io.github.washls.tideledger;

import android.os.Handler;
import android.util.AtomicFile;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import android.webkit.WebView;
import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.*;
import java.util.HashMap;
import java.util.Map;
import java.util.Properties;
import java.util.function.Consumer;

/** WebView operations stay on the UI thread. Only the offline bridge commits a login. */
final class CloudSessions {
    private final Handler main;
    private final AtomicFile index;
    private final boolean multi;
    private volatile CloudProfiles profiles;
    private boolean pendingCleanup;

    CloudSessions(Handler main, File directory, boolean upgrading) {
        this.main = main;
        index = new AtomicFile(new File(directory, "cloud-profiles-v1"));
        multi = supportsProfiles();
        try {
            Map<String,String> saved = load(upgrading);
            profiles = new CloudProfiles(saved, this::save);
            // An interrupted login can leave a named profile with no confirmed owner.
            if (multi) prune(false, null);
        } catch (IOException | IllegalArgumentException ignored) {
            // A damaged index must never be mistaken for a fresh install and pruned.
            profiles = null;
        }
    }

    private static boolean supportsProfiles() {
        try { return WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE); }
        catch (RuntimeException | LinkageError e) { return false; }
    }

    private Map<String,String> load(boolean upgrading) throws IOException {
        Map<String,String> saved = new HashMap<>();
        Properties data = new Properties();
        try (InputStream input = index.openRead()) {
            data.load(input);
        } catch (FileNotFoundException e) {
            if (index.getBaseFile().exists()) throw e;
            if (upgrading || !multi) saved.put(CloudProfiles.DEFAULT, "");
            save(saved);
            return saved;
        }
        if (!"1".equals(data.remove("version"))) throw new IOException("Invalid index");
        pendingCleanup = "1".equals(data.remove("pendingCleanup"));
        for (String key : data.stringPropertyNames()) saved.put(key, data.getProperty(key));
        return saved;
    }

    private void save(Map<String,String> owners) throws IOException {
        Properties data = new Properties();
        data.putAll(owners);
        data.setProperty("version", "1");
        if (pendingCleanup) data.setProperty("pendingCleanup", "1");
        FileOutputStream output = index.startWrite();
        try {
            data.store(output, null);
            output.getFD().sync();
            index.finishWrite(output);
        } catch (IOException e) {
            index.failWrite(output);
            throw e;
        }
    }

    boolean hasLogin(String uid) {
        return profiles != null && profiles.hasLogin(uid);
    }
    CloudProfiles.Attempt start(int id, String active, boolean fresh) {
        if (profiles == null) throw new IllegalStateException();
        return profiles.start(id, active, fresh, multi);
    }
    boolean current(CloudProfiles.Attempt attempt) {
        return profiles != null && profiles.current(attempt);
    }
    boolean capture(CloudProfiles.Attempt attempt, String link) {
        return profiles != null && profiles.capture(attempt, link);
    }

    // Call immediately after new WebView(), before any navigation or JS.
    CookieManager attach(WebView view, CloudProfiles.Attempt attempt) {
        if (CloudProfiles.DEFAULT.equals(attempt.name)) return CookieManager.getInstance();
        WebViewCompat.setProfile(view, attempt.name);
        Profile profile = WebViewCompat.getProfile(view);
        if (!attempt.name.equals(profile.getName())) throw new IllegalStateException();
        return profile.getCookieManager();
    }

    boolean finish(int id, String uid) {
        if (profiles == null) return false;
        boolean hadDefault = profiles.inUse(CloudProfiles.DEFAULT);
        boolean committed = profiles.finish(id, uid);
        boolean retireDefault = hadDefault && !profiles.inUse(CloudProfiles.DEFAULT);
        if (multi) main.post(() -> prune(retireDefault, null));
        else if (retireDefault) main.post(() -> prune(true, clean -> {
            try { if (clean) profiles.reset(true); }
            catch (IOException ignored) { /* Leave the old profile disabled. */ }
        }));
        return committed;
    }

    // Cookie removals complete independently on the main thread. Keep the
    // initial count until we have enumerated all profiles, including the default.
    private static final class Cleanup {
        final Consumer<Boolean> done;
        int outstanding = 1;
        boolean ok = true;
        Cleanup(Consumer<Boolean> done) { this.done = done; }
        void complete() {
            if (--outstanding == 0 && done != null) done.accept(ok);
        }
        void wipe(WebStorage storage, CookieManager cookies) {
            outstanding++;
            try {
                storage.deleteAllData();
                cookies.removeAllCookies(removed -> {
                    try { cookies.flush(); }
                    catch (RuntimeException e) { ok = false; }
                    complete();
                });
            } catch (RuntimeException e) {
                ok = false;
                complete();
            }
        }
    }

    private void prune(boolean clearDefault, Consumer<Boolean> done) {
        Cleanup cleanup = new Cleanup(done);
        try {
            if (clearDefault) cleanup.wipe(WebStorage.getInstance(), CookieManager.getInstance());
            if (!multi) {
                cleanup.ok &= !pendingCleanup;
                return;
            }
            ProfileStore store = ProfileStore.getInstance();
            for (String name : store.getAllProfileNames()) {
                if (!CloudProfiles.managed(name) || profiles.inUse(name)) continue;
                try {
                    try { store.deleteProfile(name); }
                    catch (IllegalStateException loaded) {
                        // Some WebViews cannot delete a loaded profile until restart.
                        // Remove its login now, then retry deletion at next startup.
                        Profile old = store.getProfile(name);
                        if (old != null) cleanup.wipe(old.getWebStorage(), old.getCookieManager());
                    }
                } catch (RuntimeException e) { cleanup.ok = false; }
            }
        } catch (RuntimeException | LinkageError e) { cleanup.ok = false; }
        finally { cleanup.complete(); }
    }

    void clearAll(WebView local, Consumer<Boolean> done) {
        try {
            if (!multi && (profiles == null || profiles.hasNamed())) pendingCleanup = true;
            if (profiles == null) profiles = new CloudProfiles(new HashMap<>(), this::save);
            // Drop all associations before the asynchronous cookie removal.
            profiles.reset(false);
            local.clearCache(true);
            prune(true, clean -> {
                try {
                    if (clean && multi && pendingCleanup) {
                        pendingCleanup = false;
                        profiles.reset(false);
                    }
                    if (clean && !multi) profiles.reset(true);
                    done.accept(clean);
                } catch (IOException e) { done.accept(false); }
            });
        } catch (IOException | RuntimeException e) { done.accept(false); }
    }
}
