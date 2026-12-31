package io.github.washls.tideledger;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/** Offline JVM tests. No android.jar, WebView or user account is required. */
public final class CloudProfilesTest {
    private static final String A = "100000001", B = "100000002";
    private static final String LINK = "https://example.invalid/aki/gacha/#/record?record_id=mock&svr_id=cn&resources_id=pool&player_id=";
    private static int count;

    private static final class Memory implements CloudProfiles.Store {
        Map<String,String> data = new HashMap<>();
        boolean fail;
        public void save(Map<String,String> next) throws IOException {
            if (fail) throw new IOException("read-only");
            data = new HashMap<>(next);
        }
        CloudProfiles load() throws IOException { return new CloudProfiles(data, this); }
    }
    private static void check(boolean ok) {
        if (!ok) throw new AssertionError("cloud check " + (count + 1));
        count++;
    }
    private static void unsupported(CloudProfiles profiles, String uid, boolean fresh) {
        try {
            profiles.start(100, uid, fresh, false);
            throw new AssertionError("fell back to another account");
        } catch (UnsupportedOperationException expected) { count++; }
    }
    private static void invalidIndex(Map<String,String> bad) {
        try {
            new CloudProfiles(bad, data -> {});
            throw new AssertionError("accepted corrupt index");
        } catch (IOException expected) { count++; }
    }
    public static void main(String[] args) throws IOException {
        Memory store = new Memory();
        CloudProfiles profiles = store.load();
        CloudProfiles.Attempt first = profiles.start(1, "", false, true);
        check(CloudProfiles.managed(first.name) && profiles.inUse(first.name));
        check(profiles.capture(first, LINK + A) && !profiles.hasLogin(A));
        check(profiles.finish(1, A) && profiles.hasLogin(A));
        CloudProfiles.Attempt other = profiles.start(2, A, true, true);
        check(!other.name.equals(first.name) && other.fresh);
        check(profiles.capture(other, LINK + B) && profiles.finish(2, B));
        check(store.data.size() == 2 && !store.data.toString().contains("mock"));

        // Reopen both profiles in either order after restarting the app.
        profiles = store.load();
        check(profiles.hasLogin(A) && profiles.hasLogin(B));
        check(profiles.start(3, B, false, true).name.equals(other.name));
        check(profiles.finish(3, ""));
        CloudProfiles.Attempt again = profiles.start(4, A, false, true);
        check(again.name.equals(first.name));
        check(!profiles.capture(again, "https://example.invalid/?player_id=" + B));
        check(!profiles.finish(4, B) && profiles.hasLogin(A) && profiles.hasLogin(B));

        // Cancellation, late events, unverified UIDs and failed writes cannot rebind a login.
        CloudProfiles.Attempt cancel = profiles.start(5, A, true, true);
        check(profiles.finish(5, "") && !profiles.inUse(cancel.name));
        CloudProfiles.Attempt retry = profiles.start(6, A, true, true);
        check(!retry.name.equals(cancel.name) && !profiles.capture(cancel, LINK + B));
        check(!profiles.finish(5, B) && profiles.current(retry));
        check(!profiles.finish(6, B));
        CloudProfiles.Attempt wrong = profiles.start(7, B, true, true);
        check(profiles.capture(wrong, LINK + A) && !profiles.finish(7, B));
        check(!profiles.inUse(wrong.name) && profiles.inUse(other.name));
        CloudProfiles.Attempt refresh = profiles.start(8, A, true, true);
        check(profiles.capture(refresh, LINK + A));
        store.fail = true;
        check(!profiles.finish(8, A) && profiles.inUse(first.name) && !profiles.inUse(refresh.name));
        store.fail = false;
        CloudProfiles.Attempt interrupted = profiles.start(9, A, true, true);
        check(profiles.capture(interrupted, LINK + B));
        profiles = store.load();
        check(!profiles.inUse(interrupted.name) && profiles.inUse(first.name) && profiles.inUse(other.name));
        CloudProfiles.Attempt replace = profiles.start(10, B, true, true);
        check(profiles.capture(replace, LINK + A) && profiles.finish(10, A));
        check(!profiles.inUse(first.name) && profiles.inUse(replace.name) && profiles.inUse(other.name));
        unsupported(profiles, A, false);
        // An expired A session in which B actually signs in must not be reused for A.
        CloudProfiles.Attempt expired = profiles.start(101, A, false, true);
        check(!profiles.capture(expired, LINK + B) && profiles.finish(101, ""));
        profiles = store.load();
        check(!profiles.hasLogin(A) && !profiles.inUse(expired.name) && profiles.inUse(other.name));
        CloudProfiles.Attempt renewal = profiles.start(102, A, false, true);
        check(!renewal.name.equals(expired.name) && !renewal.name.equals(other.name));
        check(profiles.finish(102, ""));
        profiles.reset(false);
        check(!profiles.hasNamed() && store.data.isEmpty());

        // A pre-upgrade login has no trustworthy owner until a successful ordinary import.
        store.data.put(CloudProfiles.DEFAULT, "");
        profiles = store.load();
        check(!profiles.hasLogin(A));
        CloudProfiles.Attempt added = profiles.start(11, A, true, true);
        check(!added.name.equals(CloudProfiles.DEFAULT));
        check(profiles.capture(added, LINK + B) && profiles.finish(11, B));
        CloudProfiles.Attempt legacy = profiles.start(12, A, false, true);
        check(legacy.name.equals(CloudProfiles.DEFAULT));
        check(!profiles.capture(legacy, LINK + B) && profiles.finish(12, ""));
        legacy = profiles.start(13, A, false, true);
        check(profiles.capture(legacy, LINK + A) && profiles.finish(13, A));
        check(store.load().hasLogin(A) && store.load().hasLogin(B));
        unsupported(profiles, A, true);
        unsupported(profiles, B, false);
        check(profiles.start(14, A, false, false).name.equals(CloudProfiles.DEFAULT));
        profiles.reset(false);
        check(!profiles.finish(14, A) && !profiles.inUse(CloudProfiles.DEFAULT));
        profiles.reset(true);
        check(profiles.start(15, "", false, false).name.equals(CloudProfiles.DEFAULT));
        check(profiles.finish(15, ""));
        check(profiles.start(16, "200000001", true, true).fresh);
        check(profiles.finish(16, ""));

        check(A.equals(CloudProfiles.playerId("https://example.invalid/?player_id=" + A + "#/record?record_id=mock&svr_id=cn&resources_id=pool")));
        check(A.equals(CloudProfiles.playerId(LINK + "%31" + A.substring(1))));
        check(CloudProfiles.playerId(LINK + A + "&player_id=" + B) == null);
        check(CloudProfiles.playerId(LINK + "%xx") == null);
        check(CloudProfiles.playerId(LINK + "100") == null);
        Map<String,String> invalid = new HashMap<>();
        invalid.put("user-specified", A);
        invalidIndex(invalid);
        invalid.clear();
        invalid.put(first.name, A);
        invalid.put(other.name, A);
        invalidIndex(invalid);
        System.out.println("CloudProfiles: " + count + " checks passed");
    }
}
