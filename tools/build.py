# 1) gas/Logic.gs と shared/MemoryDb.js から、画面用の gas/LogicJs.html を作る
# 2) Index.html から、ブラウザだけで動くデモ版 demo.html を作る
import pathlib
base = pathlib.Path(__file__).resolve().parent.parent
logic = (base/'gas/Logic.gs').read_text()
backend = (base/'shared/MemoryDb.js').read_text()
logicjs = ('<script>\n// このファイルは Logic.gs と同じ処理ルールを画面側でも使うためのものです（自動生成）。\n'
           '// 直接編集しないでください。tools/build.py が gas/Logic.gs から作ります。\n' + logic + '\n' + backend + '\n</script>\n')
(base/'gas/LogicJs.html').write_text(logicjs)

html = (base/'gas/Index.html').read_text()
include = "<?!= HtmlService.createHtmlOutputFromFile('LogicJs').getContent() ?>"
assert include in html
demo = '''<script>
(function(){
  var KEY='taikaiBoard.demoDb.v1';
  function fresh(){var db=new MemoryDb();seedSample_(db,new Date());return db;}
  function load(){try{var s=localStorage.getItem(KEY);if(s){return new MemoryDb(JSON.parse(s));}}catch(e){}return fresh();}
  var db=load();
  function save(){try{localStorage.setItem(KEY,JSON.stringify(db.t));}catch(e){}}
  save();
  window.DEMO_API=function(n,a,c){var r=demoApi(db,n,a,c);if(r.ok&&DEMO_WRITE[n])save();return r;};
  window.DEMO_RESET=function(){db=fresh();save();};
})();
</script>
'''
html = html.replace(include, logicjs + demo)
html = html.replace('<?!= bootJson ?>', '{"tid":"","appUrl":""}')
html = html.replace('<base target="_top">\n', '')
(base/'demo').mkdir(exist_ok=True)
(base/'demo/index.html').write_text(html)

# 3) GitHub Pages 用 site/index.html（データは Apps Script の doPost 経由）
API_URL = 'https://script.google.com/macros/s/AKfycbyYdo6THUcp795F0--dX6oAVHrJjG67JBw9qnjvX40RuCED_tSvIXK1ha3E5AsIRTmR4g/exec'
site = (base/'gas/Index.html').read_text()
site = site.replace(include, logicjs + '<script>window.API_URL = %s;</script>\n' % repr(API_URL).replace("'", '"'))
site = site.replace('<?!= bootJson ?>', '{"tid":"","appUrl":""}').replace('<base target="_top">\n', '')
assert '<?' not in site
(base/'site').mkdir(exist_ok=True)
(base/'site/index.html').write_text(site)
print('ok', len(html), len(site))
