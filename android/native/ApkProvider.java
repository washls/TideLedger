package io.github.washls.tideledger;

import android.content.*;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.*;

/** Grants the system installer read access to just the verified APK. */
public final class ApkProvider extends ContentProvider {
    static final String TYPE = "application/vnd.android.package-archive";
    static Uri uri(Context context) {
        return Uri.parse("content://"+context.getPackageName()+".updates/TideLedger.apk");
    }
    static File apk(Context context) { return new File(context.getCacheDir(), "verified-update.apk"); }
    private File file(Uri uri) {
        if(!uri(getContext()).equals(uri))throw new SecurityException();
        return apk(getContext());
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){file(uri);return TYPE;}
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        if(!"r".equals(mode))throw new SecurityException();
        return ParcelFileDescriptor.open(file(uri),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] projection,String selection,String[] args,String sort) {
        File apk=file(uri);
        if(projection==null)projection=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor result=new MatrixCursor(projection);
        MatrixCursor.RowBuilder row=result.newRow();
        for(String name:projection) {
            if(OpenableColumns.DISPLAY_NAME.equals(name)) row.add("TideLedger.apk");
            else if(OpenableColumns.SIZE.equals(name)) row.add(apk.length());
            else row.add(null);
        }
        return result;
    }
    @Override public int delete(Uri uri,String selection,String[] args){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public Uri insert(Uri uri,ContentValues values){throw new UnsupportedOperationException();}
}
