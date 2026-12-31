package io.github.washls.tideledger;

import java.io.IOException;
import java.net.URLDecoder;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** The index contains only opaque WebView profile names and verified player IDs. */
final class CloudProfiles {
    static final String DEFAULT = "default";
    interface Store {
        void save(Map<String,String> owners) throws IOException;
    }
    static final class Attempt {
        final int id;
        final String name, expected;
        final boolean fresh;
        private String captured;

        Attempt(int id, String name, String expected, boolean fresh) {
            this.id = id;
            this.name = name;
            this.expected = expected;
            this.fresh = fresh;
        }
    }

    private Map<String,String> owners;
    private final Store store;
    private Attempt pending;

    CloudProfiles(Map<String,String> saved, Store store) throws IOException {
        this.store = store;
        owners = new HashMap<>();
        for (Map.Entry<String,String> entry : saved.entrySet()) {
            String name = entry.getKey(), uid = entry.getValue();
            // Only a pre-upgrade default session can initially have an unknown owner.
            if ((!managed(name) && !DEFAULT.equals(name)) ||
                (!valid(uid) && !(DEFAULT.equals(name) && "".equals(uid))) ||
                owners.containsValue(uid)) throw new IOException("Invalid cloud index");
            owners.put(name, uid);
        }
    }

    static boolean managed(String name) {
        return name != null && name.matches("tide-[a-f0-9]{32}");
    }
    private static boolean valid(String uid) {
        return uid != null && uid.matches("1[0-9]{5,13}");
    }
    private String find(String uid) {
        for (Map.Entry<String,String> entry : owners.entrySet())
            if (entry.getValue().equals(uid)) return entry.getKey();
        return null;
    }
    synchronized boolean hasLogin(String uid) {
        return valid(uid) && find(uid) != null;
    }
    synchronized boolean inUse(String name) {
        return owners.containsKey(name) || (pending != null && pending.name.equals(name));
    }
    synchronized boolean current(Attempt attempt) {
        return pending != null && pending == attempt;
    }
    synchronized boolean hasNamed() {
        for (String name : owners.keySet()) if (managed(name)) return true;
        return false;
    }
    synchronized Attempt start(int id, String active, boolean fresh, boolean multi) {
        if (pending != null || id <= 0 || active == null || (!active.isEmpty() && !active.matches("[0-9]{6,14}")))
            throw new IllegalStateException();
        String name = fresh ? null : find(active);
        if (!fresh && name == null && "".equals(owners.get(DEFAULT))) name = DEFAULT;
        // Never silently open the current account when isolation is unavailable.
        if (name == null && multi) name = "tide-" + UUID.randomUUID().toString().replace("-", "");
        if (name == null || (!multi && !DEFAULT.equals(name))) throw new UnsupportedOperationException();
        return pending = new Attempt(id, name, fresh ? "" : active, fresh);
    }

    // The game can put the parameters before the hash or in the fragment route.
    // Decode only the player ID and never persist the record link or query token.
    static String playerId(String link) {
        String uid = null;
        boolean record = false, server = false, pool = false;
        try {
            for (String part : link.split("#", 2)) {
                int start = part.indexOf('?');
                if (start < 0) continue;
                for (String pair : part.substring(start + 1).split("&")) {
                    int eq = pair.indexOf('=');
                    if (eq < 0 || eq == pair.length() - 1) continue;
                    String key = URLDecoder.decode(pair.substring(0, eq), "UTF-8");
                    if ("record_id".equals(key)) record = true;
                    if ("svr_id".equals(key)) server = true;
                    if ("resources_id".equals(key)) pool = true;
                    if (!"player_id".equals(key)) continue;
                    String value = URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                    if (!valid(value) || (uid != null && !uid.equals(value))) return null;
                    uid = value;
                }
            }
        } catch (IOException | IllegalArgumentException e) { return null; }
        return record && server && pool ? uid : null;
    }

    synchronized boolean capture(Attempt attempt, String link) {
        if (pending == null || pending != attempt || pending.captured != null) return false;
        String uid = playerId(link);
        if (uid == null) return false;
        pending.captured = uid;
        return pending.expected.isEmpty() || pending.expected.equals(uid);
    }

    // Called from the offline page only after committing the matching archive.
    // A failed write must leave both the old UID and its profile usable.
    synchronized boolean finish(int id, String verifiedUid) {
        if (pending == null || pending.id != id) return false;
        Attempt old = pending;
        pending = null;
        if (old.captured != null && !old.expected.isEmpty() && !old.expected.equals(old.captured)) {
            // The user signed into B inside A's expired page. Retire only that
            // incorrect binding, never B's separate profile or the unclaimed legacy one.
            if (old.expected.equals(owners.get(old.name))) {
                Map<String,String> next = new HashMap<>(owners);
                next.remove(old.name);
                try { store.save(next); }
                catch (IOException e) { return false; }
                owners = next;
            }
            return "".equals(verifiedUid);
        }
        if ("".equals(verifiedUid)) return true;
        if (!valid(verifiedUid) || !verifiedUid.equals(old.captured)) return false;
        String previous = find(verifiedUid);
        if (old.name.equals(previous)) return true;
        Map<String,String> next = new HashMap<>(owners);
        if (previous != null) next.remove(previous);
        next.put(old.name, verifiedUid);
        try { store.save(next); }
        catch (IOException e) { return false; }
        owners = next;
        return true;
    }

    synchronized void reset(boolean allowDefault) throws IOException {
        Map<String,String> next = new HashMap<>();
        if (allowDefault) next.put(DEFAULT, "");
        store.save(next);
        pending = null;
        owners = next;
    }
}
