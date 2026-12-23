package io.github.washls.tideledger;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.*;
import static io.github.washls.tideledger.MaterialDownload.bytes;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static io.github.washls.tideledger.MaterialDownload.require;

// The local UI supplies only fixed operations, snapshot keys and byte offsets.
// This class has no reference to account data, login WebViews or cover storage.
final class MaterialFiles {
    private static final int MB=1024*1024;
    private final File dir;
    private final Context app;
    private final MaterialDownload network=new MaterialDownload();
    MaterialFiles(Context context){
        app=context.getApplicationContext();
        dir=new File(app.getNoBackupFilesDir(),"materials");
    }
    void cancel(){network.cancel();}
    private static String base64(byte[] b){return Base64.encodeToString(b,Base64.NO_WRAP);}
    String execute(String op,String key,String value)throws IOException{
        require(key!=null&&value!=null&&key.length()<=160&&value.length()<=6*MB);
        if("get".equals(op))return base64(network.download(key,value));
        if("builtin".equals(op)){
            require(key.matches("(icons|portraits)/[1-9][0-9]{0,14}\\.webp"));
            return base64(bytes(app.getAssets().open("site/assets/"+key),2*MB));
        }
        require(dir.isDirectory()||dir.mkdirs());
        require(dir.getCanonicalFile().equals(new File(app.getNoBackupFilesDir().getCanonicalFile(),"materials")));
        if("prune".equals(op)){
            Set<String> keep=new HashSet<>(Arrays.asList(value.split(",")));
            File[] list=dir.listFiles();
            require(list!=null);
            for(File file:list){
                String name=file.getName();
                if(name.matches("[0-9a-f]{64}\\.webp(?:\\.new|\\.bak)?")&&!keep.contains(name.substring(0,64))){
                    require(file.isFile()&&file.delete());
                }
            }
            return "";
        }
        boolean index="index".equals(key);
        require(index||key.matches("[0-9a-f]{64}"));
        File file=new File(dir,index?"index.json":key+".webp");
        AtomicFile target=new AtomicFile(file);
        if("read".equals(op)){
            try{
                byte[] b=bytes(target.openRead(),index?6*MB:2*MB);
                return index?new String(b,StandardCharsets.UTF_8):base64(b);
            }catch(FileNotFoundException e){return "";}
        }
        require("write".equals(op));
        byte[] data=index?value.getBytes(StandardCharsets.UTF_8):Base64.decode(value,Base64.NO_WRAP);
        require(data.length<=(index?6:2)*MB);
        FileOutputStream out=target.startWrite();
        try{out.write(data);target.finishWrite(out);}
        catch(IOException e){target.failWrite(out);throw e;}
        return "";
    }
}
