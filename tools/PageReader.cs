// Offline adapter for the Chinese Convene History table. No input simulation.
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Globalization;

class PageReader {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr wnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr wnd,out Rectangle r);
    [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr wnd,ref Point p);
    static Bitmap Visible(IntPtr game, IntPtr web){
        IntPtr front=GetForegroundWindow();
        if(front==IntPtr.Zero || (front!=game && front!=web))return null;
        Rectangle rect; var origin=new Point(0,0);
        if(!GetClientRect(game,out rect) || !ClientToScreen(game,ref origin) || rect.Width<800 || rect.Height<480)
            throw new ArgumentException();
        var area=Rectangle.FromLTRB((int)(rect.Width*.055),(int)(rect.Height*.088),(int)(rect.Width*.945),(int)(rect.Height*.913));
        var image=new Bitmap(area.Width,area.Height,PixelFormat.Format32bppArgb);
        if(GetForegroundWindow()!=front)throw new InvalidOperationException();
        using(var g=Graphics.FromImage(image))g.CopyFromScreen(origin.X+area.X,origin.Y+area.Y,0,0,area.Size);
        if(GetForegroundWindow()!=front){image.Dispose();throw new InvalidOperationException();}
        return image;
    }
    delegate bool EnumCallback(IntPtr w,IntPtr param);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumCallback callback,IntPtr param);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w,out Rectangle r);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr w,out int pid);
    static IntPtr WebWindow(IntPtr game){
        Rectangle gameRect;
        if(!GetWindowRect(game,out gameRect))return IntPtr.Zero;
        var ids=Process.GetProcessesByName("KRWebClient").Select(p=>p.Id).ToArray();
        var windows=new List<IntPtr>();
        EnumWindows((h,p)=>{
            int id; Rectangle rect;
            GetWindowThreadProcessId(h,out id);
            if(!ids.Contains(id) || !IsWindowVisible(h) || IsIconic(h) || !GetWindowRect(h,out rect))return true;
            // RECT stores right and bottom in its last two fields. Allow for a narrow window frame.
            if(Math.Abs(rect.X-gameRect.X)<=32 && Math.Abs(rect.Y-gameRect.Y)<=84 &&
               Math.Abs(rect.Width-gameRect.Width)<=32 && Math.Abs(rect.Height-gameRect.Height)<=32)
                windows.Add(h);
            return true;
        },IntPtr.Zero);
        return windows.Count==1 ? windows[0] : IntPtr.Zero;
    }
    static OcrEngine engine;
    static OcrResult Read(Bitmap b) {
        using(var stream=new MemoryStream()){
            b.Save(stream,ImageFormat.Png);
            stream.Position=0;
            using(var input=stream.AsRandomAccessStream()){
                var decoder=BitmapDecoder.CreateAsync(input).AsTask().Result;
                using(var bitmap=decoder.GetSoftwareBitmapAsync().AsTask().Result)
                    return engine.RecognizeAsync(bitmap).AsTask().Result;
            }
        }
    }
    static readonly string[] pools={"","角色活动","武器活动","角色常驻","武器常驻","新手唤取","新手自选","感恩定向","角色新旅","武器新旅","角色联动","武器联动","角色忆旅","武器忆旅"};
    static int Pool(string text) {
        text=text.Replace("角色精准","角色活动").Replace("武器精准","武器活动");
        if(text.Contains("感恩定向"))return 7;
        var possible=Enumerable.Range(1,pools.Length-1).Where(k=>text.Contains(pools[k])).ToArray();
        return possible.Length==1 ? possible[0] : 0;
    }
    static string Text(string s){return Regex.Replace(s.Normalize(NormalizationForm.FormKC),@"\s+","");}
    static string Name(string s){return Regex.Replace(Text(s),@"[·•‧・.、]","");}
    static readonly Regex stamp = new Regex(@"20\d\d[-一－—–‐−./]\d\d[-一－—–‐−./]\d\d\d\d:\d\d:\d\d");
    static readonly Regex numbers = new Regex(@"^(\d{1,4})/(\d{1,4})$");
    class Row {
        public double y;
        public string time, id;
        public bool conflict;
    }
    class Page {
        public int pool, page, total;
        public bool conflict;
        public List<Row> rows=new List<Row>();
        public int Valid(){
            if(conflict || rows.Any(x=>x.conflict))return 10;
            if(pool==0)return 7;
            if(page<1 || total<page)return 8;
            if(rows.Count<1 || rows.Count>5 || (page<total && rows.Count!=5))return 9;
            if(rows.Any(x=>x.time==null))return 11;
            if(rows.Any(x=>x.id==null))return 12;
            return 0;
        }
        public Row At(double y) {
            Row row=rows.FirstOrDefault(r=>Math.Abs(r.y-y)<.022);
            if(row==null){row=new Row{y=y};rows.Add(row);}
            return row;
        }
        public void Inspect(OcrResult result,int width,int height,Dictionary<string,string> catalog){
            var poolId=Pool(Text(result.Text));
            if(poolId>0){
                if(pool!=0 && pool!=poolId)conflict=true;
                pool=poolId;
            }
            foreach(var line in result.Lines) {
                var box=line.Words.First().BoundingRect;
                double y=(box.Y+box.Height*.5)/height;
                var text=Text(line.Text);
                if(y>.70) {
                    var m=numbers.Match(text);
                    if(m.Success) {
                        int p=int.Parse(m.Groups[1].Value),n=int.Parse(m.Groups[2].Value);
                        if(page>0 && (page!=p || total!=n))conflict=true;
                        page=p;total=n;
                    }
                }
                if(y<.20 || y>.85)continue;
                var date=stamp.Match(text);
                if(date.Success) {
                    DateTime parsed;
                    string val=Regex.Replace(date.Value,@"[一－—–‐−./]","-").Insert(10," ");
                    if(DateTime.TryParseExact(val,"yyyy-MM-dd HH:mm:ss",CultureInfo.InvariantCulture,DateTimeStyles.None,out parsed)){
                        var row=At(y);
                        if(row.time!=null && row.time!=val)row.conflict=true;
                        row.time=val;
                    }
                }
                string id;
                string name=Regex.Replace(Name(text),@"[(（]?[345][星★][)）]?$","");
                if(catalog.TryGetValue(name,out id)) {
                    var row=At(y);
                    if(row.id!=null && row.id!=id)row.conflict=true;
                    row.id=id;
                }
            }
        }
    }
    static int Main(string[] args) {
        SetProcessDPIAware();
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        try {
            var catalog=Console.In.ReadToEnd().Split('\n').Select(x=>x.Trim().Split('\t'))
                .Where(x=>x.Length==2 && Regex.IsMatch(x[0],@"^\d{1,15}$") && x[1].Length>0)
                .GroupBy(x=>Name(x[1])).Where(g=>g.Count()==1).ToDictionary(g=>g.Key,g=>g.First()[0]);
            if(catalog.Count==0)return 13;
            var process=Process.GetProcessesByName("Client-Win64-Shipping").SingleOrDefault(p=>p.MainWindowTitle.Trim()=="鸣潮");
            if(process==null)return 2;
            var w=process.MainWindowHandle;
            if(w==IntPtr.Zero)return 2;
            if(IsIconic(w))return 15;
            engine=OcrEngine.TryCreateFromLanguage(new Language("zh-Hans-CN"));
            if(engine==null)return 14;
            var table=new Page();
            var web=WebWindow(w);
            using(var image=Visible(w,web)){
                if(image==null)return 3;
                int light=0,ink=0;
                for(int x=0;x<image.Width;x+=32)
                    for(int y=0;y<image.Height;y+=32) {
                        var p=image.GetPixel(x,y).GetBrightness();
                        if(p>.65)light++;
                        if(p<.15)ink++;
                    }
                if(light==0 || light<ink/8)return 17;
                bool history=false,hasText=false;
                foreach (var target in new[]{2280,3190,4100}) {
                    var width=Math.Min(target,(int)OcrEngine.MaxImageDimension);
                    if(width*image.Height/image.Width>OcrEngine.MaxImageDimension)return 4;
                    using(var view=new Bitmap(image,width,width*image.Height/image.Width)){
                        var result=Read(view);
                        if(result.Lines.Count>0)hasText=true;
                        if(Text(result.Text).Contains("记录"))history=true;
                        table.Inspect(result,view.Width,view.Height,catalog);
                        if(history && table.Valid()==0)break;
                    }
                }
                if(!hasText)return 17;
                if(!history)return 5;
            }
            int code=table.Valid();
            if(args.Length==1 && args[0]=="--pipe" && Console.IsOutputRedirected && Console.IsInputRedirected) {
                if(code==0){
                    Console.WriteLine("{0} {1} {2}",table.pool,table.page,table.total);
                    foreach(var row in table.rows.OrderBy(x=>x.y)) Console.WriteLine("{0} {1}",row.id,row.time);
                }
            } else {
                Console.WriteLine("pool={0} dates={1} names={2} valid={3} status={4}",pools[table.pool],table.rows.Count(x=>x.time!=null),table.rows.Count(x=>x.id!=null),table.rows.Count(x=>x.id!=null && x.time!=null),code);
            }
            return code;
        } catch(Exception e) {if(args.Length==0)Console.WriteLine(e.GetType().Name);return 6;}
    }
}
