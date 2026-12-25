// 処理ルールのテスト： node tests/test.js
const fs=require('fs'),vm=require('vm');
const path=require('path');const base=path.join(__dirname,'..')+'/';
const ctx={console};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(base+'gas/Logic.gs','utf8')+'\n'+fs.readFileSync(base+'shared/MemoryDb.js','utf8'),ctx);
const db=new ctx.MemoryDb(); ctx.seedSample_(db,new Date(2026,11,17));
let fails=0;
const A=(n,a,c)=>ctx.demoApi(db,n,a,c);
const ok=(cond,msg)=>{console.log((cond?'PASS ':'FAIL ')+msg); if(!cond) fails++;};
let b=A('board',['T001','U001']).data;
ok(b.counts.yes===7,'yes count 7 (got '+b.counts.yes+')');
ok(b.teams.length===2 && b.teams[0].status==='確定','confirmed team first');
ok(b.groups.seeking.map(x=>x.name).join()==='山本,中村','seeking = 山本,中村 got '+b.groups.seeking.map(x=>x.name));
ok(b.groups.unanswered.length===16-7-1-1,'unanswered 7 got '+b.groups.unanswered.length);
// 一覧の「探し中」は大会ページと同じ人数で、検討中の人も含む。個人戦は対象外
const seek=id=>A('bootstrap',['U001']).data.tournaments.find(x=>x.id===id).seeking;
ok(seek('T001')===3 && b.counts.seeking===3 && seek('T002')===1,'list shows seeking count got '+seek('T001')+','+seek('T002'));
// confirm with too few
let r=A('setTeamConfirmed',['U006',b.teams[1].id,true]); ok(!r.ok && /あと1人/.test(r.error),'cannot confirm 2/3: '+r.error);
// non-leader add
r=A('addMember',['U008',b.teams[1].id,'U009']); ok(!r.ok,'non-leader cannot add');
r=A('addMember',['U006',b.teams[1].id,'U008'],{tid:'T001',userId:'U006'}); ok(r.ok && r.board.groups.seeking.length===1,'leader adds seeking member'); ok(seek('T001')===2 && r.board.counts.seeking===2,'list seeking drops after joining');
r=A('setTeamConfirmed',['U006',b.teams[1].id,true]); ok(r.ok,'confirm 3');
r=A('addMember',['U001',b.teams[1].id,'U012']); ok(!r.ok && /確定済み/.test(r.error),'cannot add to confirmed');
// person already in team cannot join another
r=A('createTeam',['U004','T001','X']); ok(!r.ok,'member of team cannot create another');
// intent change while in team blocked
r=A('saveEntry',['U004','T001','出ない','']); ok(!r.ok,'leave intent blocked while in team');
// leave team flow
r=A('setTeamConfirmed',['U003',b.teams[0].id,false]); ok(r.ok,'unconfirm');
r=A('removeMember',['U004',b.teams[0].id,'U004']); ok(r.ok,'self leave');
r=A('addMember',['U005',b.teams[0].id,'U013']); ok(r.ok,'non-creator member can add'); r=A('removeMember',['U013',b.teams[0].id,'U013']); ok(r.ok,'member leaves'); r=A('removeMember',['U003',b.teams[0].id,'U005']); ok(r.ok,'member removes other');
r=A('saveEntry',['U004','T001','出ない','']); ok(r.ok,'now can say no');
// max
let t=A('createTeam',['U013','T001','五人']).data.teamId;
['U014','U015','U016'].forEach(u=>A('addMember',['U013',t,u]));
r=A('addMember',['U013',t,'U002']); ok(!r.ok && /最大/.test(r.error),'max 4 enforced');
// same-day: create another tournament same date
const d=A('board',['T001']).data.tournament.date;
let nt=A('createTournament',['U001',{name:'同日大会',date:d,format:'ペア'}]).data.tournamentId;
r=A('createTeam',['U013',nt,'P']); ok(!r.ok && /同じ日/.test(r.error),'same-day double team blocked');
r=A('saveEntry',['U009',nt,'出る','']); ok(r.ok && /同じ日/.test(r.data.warning),'same-day yes warning');
r=A('createTournament',['U005',{name:'メンバー登録の大会',date:'2027-03-01',format:'チーム',min:2,max:3,id:'TMEMBER001'}]); ok(r.ok && r.data.tournamentId==='TMEMBER001','member can create tournament');
r=A('updateTournament',['U006','TMEMBER001',{name:'x',date:'2027-03-01',format:'個人'}]); ok(!r.ok,'other member cannot edit');
r=A('updateTournament',['U005','TMEMBER001',{name:'直した大会',date:'2027-03-02',format:'チーム',min:2,max:3}]); ok(r.ok && A('board',['TMEMBER001','U005']).data.tournament.name==='直した大会','creator can edit');
ok(A('board',['TMEMBER001','U005']).data.tournament.canManage && !A('board',['TMEMBER001','U006']).data.tournament.canManage && A('board',['TMEMBER001','U001']).data.tournament.canManage,'canManage flags');
r=A('setTournamentStatus',['U006','TMEMBER001','取消']); ok(!r.ok,'other member cannot cancel');
// サークル外の人
let g=A('createTeam',['U005','TMEMBER001','',]).data.teamId;
r=A('addGuest',['U005',g,'外部さん','MGUEST00001'],{tid:'TMEMBER001',userId:'U005'}); ok(r.ok && r.board.teams[0].members.some(m=>m.guest&&m.name==='外部さん'&&m.id==='MGUEST00001') && r.board.teams[0].label==='田中・外部さん','guest added');
r=A('addGuest',['U005',g,'外部さん']); ok(!r.ok,'duplicate guest blocked');
r=A('addGuest',['U006',g,'他人']); ok(!r.ok,'non-member cannot add guest');
r=A('setTeamConfirmed',['U005',g,true]); ok(r.ok,'confirm with guest (2/2..3)');
r=A('updateTournament',['U005','TMEMBER001',{name:'直した大会',date:'2027-03-02',format:'チーム',min:1,max:1}]); ok(!r.ok,'cannot shrink max below team');
A('setTeamConfirmed',['U005',g,false]);
r=A('removeMember',['U005',g,'MGUEST00001']); ok(r.ok && !r.data.disbanded,'guest removed');
A('addGuest',['U005',g,'外部2','MGUEST00002']);
r=A('removeMember',['U005',g,'U005']); ok(r.ok && r.data.disbanded,'last circle member leaving disbands even with guest');
r=A('setTournamentStatus',['U005','TMEMBER001','取消']); ok(r.ok && !A('bootstrap',['U005']).data.tournaments.some(t=>t.id==='TMEMBER001'),'creator cancels, hidden from list');
// solo
r=A('saveEntry',['U002','T003','出る','']); b=A('board',['T003','U002']).data;
ok(b.teams.length===1&&b.teams[0].status==='確定'&&b.me.teamId,'solo auto-confirmed'); ok(seek('T003')===0,'solo has no seeking');
r=A('saveEntry',['U002','T003','出ない','']); b=A('board',['T003','U002']).data;
ok(r.ok&&b.teams.length===0,'solo cancel removes');
// closed tournament
A('setTournamentStatus',['U001','T002','締切']);
r=A('saveEntry',['U005','T002','出る','']); ok(!r.ok,'closed blocks member');
r=A('saveEntry',['U001','T002','出る','']); ok(r.ok,'admin can still edit');
// leader alone leaves -> disband
let p=A('createTeam',['U010','T001','ソロ']).data.teamId;
r=A('removeMember',['U010',p,'U010']); ok(r.ok&&r.data.disbanded,'disband when alone');
// bootstrap
let bs=A('bootstrap',['U003']).data; ok(bs.tournaments.length===4 && bs.me.name==='鈴木','bootstrap '+bs.tournaments.map(x=>x.name));
// escape: names with html
r=A('createTeam',['U011','T001','<img src=x onerror=alert(1)>']); ok(r.ok,'html-ish name stored as text (escaped in UI)');
r=A('createTeam',['U002','T001',''],{tid:'T001',userId:'U002'}); ok(r.ok && r.board.teams.some(x=>x.label==='佐藤' && x.name===''),'unnamed team ok');
let ut=r.data.teamId; A('addMember',['U002',ut,'U012']); A('addMember',['U002',ut,'U009']); A('setTeamConfirmed',['U002',ut,true]); r=A('renameTeam',['U002',ut,'あとから命名'],{tid:'T001',userId:'U002'}); ok(r.ok && r.board.teams.some(x=>x.name==='あとから命名' && x.status==='確定'),'rename after confirm');

// 本人登録
r=A('registerUser',['新入生A','UNEW0000001']); ok(r.ok && r.data.userId==='UNEW0000001','self register');
r=A('registerUser',[' 新入生 a ','UNEW0000002']); ok(!r.ok && /もう登録/.test(r.error),'duplicate name blocked');
r=A('registerUser',['','UNEW0000003']); ok(!r.ok,'empty name blocked');
let bsA=A('bootstrap',['U001']).data; ok(bsA.pendingUsers.length===1 && bsA.pendingUsers[0].name==='新入生A','admin sees pending');
ok(A('bootstrap',['U005']).data.pendingUsers.length===0,'member sees no pending');
r=A('saveEntry',['UNEW0000001','T001','出る','']); ok(r.ok,'new user can answer');
r=A('reviewUser',['U005','UNEW0000001',true]); ok(!r.ok,'non-admin cannot review');
r=A('registerUser',['いたずら','UNEW0000004']); r=A('reviewUser',['U001','UNEW0000004',false]); ok(r.ok && !A('bootstrap',['U001']).data.users.some(u=>u.name==='いたずら'),'reject hides user');
r=A('reviewUser',['U001','UNEW0000001',true]); ok(r.ok && A('bootstrap',['U001']).data.pendingUsers.length===0,'approve clears pending');

// 大会の記録とリンク
ctx.today=db.now().slice(0,10);
const past='2020-05-01';
r=A('createTournament',['U005',{name:'過去の大会',date:past,format:'チーム',min:2,max:3,id:'TPAST00001',links:[{name:'対戦表',url:'https://docs.google.com/spreadsheets/d/abc'}]}]); ok(r.ok,'tournament with link');
b=A('board',['TPAST00001','U005']).data; ok(b.tournament.links.length===1 && b.tournament.links[0].name==='対戦表' && b.tournament.links[0].url==='https://docs.google.com/spreadsheets/d/abc','link round trip');
r=A('createTournament',['U005',{name:'x',date:past,format:'ペア',links:[{name:'a',url:'javascript:alert(1)'}]}]); ok(!r.ok && /https/.test(r.error),'non-http link blocked');
r=A('createTournament',['U005',{name:'x',date:past,format:'ペア',links:[1,2,3,4].map(i=>({name:'n'+i,url:'https://e.com/'+i}))}]); ok(!r.ok,'max 3 links');
ok(ctx.linksText_([{name:'=IMPORTXML(1)',url:'https://e.com/'}]).indexOf('=')!==0,'link name cannot start a formula');
ok(ctx.linksText_([{name:'',url:'https://e.com/a'}])==='https://e.com/a','link without name');
A('updateTournament',['U005','TPAST00001',{name:'過去の大会',date:past,format:'チーム',min:2,max:3}]); ok(A('board',['TPAST00001']).data.tournament.links.length===1,'update without links keeps them');
let p1=A('createTeam',['U006','TPAST00001','甲']).data.teamId; A('addMember',['U006',p1,'U007']); A('setTeamConfirmed',['U006',p1,true]);
let p2=A('createTeam',['U008','TPAST00001','乙']).data.teamId; A('addMember',['U008',p2,'U009']); 
const save=(u,x)=>A('saveResults',[u,'TPAST00001',x]);
ok(A('board',['TPAST00001','U006']).data.record.canRecord && !A('board',['TPAST00001','U010']).data.record.canRecord,'canRecord: participant yes, other no');
r=save('U010',{results:[{teamId:p1,grade:'優勝'}]}); ok(!r.ok,'non-participant cannot record');
r=save('U006',{results:[{teamId:p2,grade:'優勝'}]}); ok(!r.ok,'unconfirmed team cannot be recorded');
r=save('U006',{teamCount:'３２',results:[{teamId:p1,grade:'準優勝',rank:'9',note:'惜しい'}]}); b=A('board',['TPAST00001','U006']).data;
ok(r.ok && !r.data.ended && b.record.teamCount==='32' && b.record.teams[0].rank==='2' && b.record.teams[0].note==='惜しい','grade fixes rank, full-width count');
A('setTeamConfirmed',['U008',p2,true]);
r=save('U008',{results:[{teamId:p2,grade:'その他',rank:'33'}]}); ok(!r.ok && /大きく/.test(r.error),'rank over team count');
r=save('U008',{results:[{teamId:p2,grade:'',rank:'5'}]}); ok(!r.ok && /選んで/.test(r.error),'rank needs grade');
r=save('U008',{teamCount:'1'}); ok(!r.ok && /少なく/.test(r.error),'count under own teams');
r=save('U008',{results:[{teamId:p2,grade:'予選敗退'}]}); b=A('board',['TPAST00001','U008']).data;
ok(r.ok && r.data.ended && b.tournament.status==='終了' && b.record.missing===0 && b.record.teams.map(x=>x.label).join()==='甲,乙','complete -> ended, partial save keeps other team');
r=save('U006',{results:[{teamId:p1,grade:'優勝'}]}); ok(r.ok && db.all('results').length===2,'can fix after ended, no duplicate row');
r=save('U006',{results:[{teamId:p1,grade:''}]}); ok(r.ok && A('board',['TPAST00001']).data.record.missing===1,'can clear');
r=A('saveResults',['U001','T001',{results:[]}]); ok(!r.ok && /当日/.test(r.error)===(A('board',['T001']).data.tournament.date>ctx.today),'future tournament cannot be recorded');
let bp=A('bootstrap',['U006']).data.tournaments.find(x=>x.id==='TPAST00001'); ok(bp.isPast && bp.record.recorded===1,'bootstrap has record');
// 「成績」がまだない古いデータでも開ける
let old=JSON.parse(JSON.stringify(db.t)); delete old.results; ok(ctx.demoApi(new ctx.MemoryDb(old),'bootstrap',['U006']).ok,'old snapshot without results');

// 過去の大会をまとめて記録
const pr=(u,x)=>A('savePastRecord',[u,x]);
const base1={id:'TOLD0000001',name:'春の大会',date:'2019-04-01',format:'チーム',teamCount:'10',links:[{name:'結果',url:'https://e.com/r'}],teams:[
 {id:'TMOLD000001',name:'昔のチーム',members:['U003','U004'],guests:['卒業生'],grade:'3位'},
 {id:'TMOLD000002',name:'',members:['U005','U006'],guests:[],grade:'予選敗退',rank:'8'}]};
const copy=x=>JSON.parse(JSON.stringify(x));
r=pr('U010',base1); b=A('board',['TOLD0000001','U010']).data; ok(r.ok && b.tournament.archive && b.tournament.status==='終了' && b.record.missing===0 && b.record.teams[0].people.length===3 && b.record.teams[1].label==='田中・伊藤','past record saved without the recorder '+(r.error||''));
let cnt=()=>['tournaments','teams','team_members','results'].map(t=>db.all(t).length).join(); let c0=cnt();
r=pr('U010',base1); ok(r.ok && cnt()===c0,'same record resent does not duplicate');
r=pr('U011',base1); ok(!r.ok,'others cannot edit the record');
let e1=copy(base1); e1.removed=['TMOLD000002']; e1.name='春の大会2'; e1.teams=[Object.assign(e1.teams[0],{members:['U003','U007'],grade:'優勝'}),{id:'TMOLD000003',name:'新',members:['U004'],guests:[],grade:''}];
r=pr('U010',e1); b=A('board',['TOLD0000001','U010']).data; ok(r.ok && b.tournament.name==='春の大会2' && b.record.teams.map(x=>x.people.map(p=>p.name).join('+')).join('|')==='鈴木+卒業生+渡辺|高橋' && b.record.teams[0].grade==='優勝' && b.record.missing===1,'edit past record '+JSON.stringify(b.record.teams.map(x=>x.members)));
const bad=(f,msg)=>{const x=copy(base1); x.id='TOLD0000009'; x.name='別'; f(x); const n=cnt(); const q=pr('U010',x); ok(!q.ok && cnt()===n,msg+': '+q.error);};
bad(x=>{x.teams[1].members=['U003']},'same person twice'); bad(x=>{x.teams=[]},'no teams'); bad(x=>{x.teams[1].members=[]},'empty team'); bad(x=>{x.date='2099-01-01'},'future date');
bad(x=>{x.teams[1].rank='11'},'rank over count'); bad(x=>{x.name='春の大会2'},'same name and date'); bad(x=>{x.format='ペア'},'pair with 3'); bad(x=>{x.name=''},'no name'); bad(x=>{x.links=[{name:'x',url:'ftp://a'}]},'bad link'); bad(x=>{x.teams[1].name='昔のチーム'},'same team name');
r=pr('U001',Object.assign(copy(base1),{id:'TPAST00001'})); ok(!r.ok,'normal tournament cannot be overwritten');
r=pr('U010',{id:'TOLD0000005',name:'個人戦',date:'2018-04-01',format:'個人',teams:[{members:['U003'],grade:'優勝'},{guests:['OB']}]}); b=A('board',['TOLD0000005']).data; ok(r.ok && b.record.teams[0].label==='鈴木','solo past record '+(r.error||''));

// すでにある過去の大会に各自が足す
const pt=(u,t,x)=>A('savePastTeam',[u,t,x]);
r=pt('U012','TOLD0000001',{team:{id:'TMADD000001',name:'後から',members:['U012'],guests:['山本'],grade:'ベスト4'}}); b=A('board',['TOLD0000001','U012']).data; ok(r.ok && b.tournament.archive && b.record.teams.length===3 && b.record.teams.find(x=>x.id==='TMADD000001').canEdit,'anyone adds own team '+(r.error||''));
c0=cnt(); r=pt('U012','TOLD0000001',{team:{id:'TMADD000001',name:'後から',members:['U012'],guests:['山本'],grade:'ベスト4'}}); ok(r.ok && cnt()===c0,'resend does not duplicate');
r=pt('U013','TOLD0000001',{team:{id:'TMADD000001',name:'乗っ取り',members:['U013'],grade:'優勝'}}); ok(!r.ok,'others cannot edit the added team');
r=pt('U013','TOLD0000001',{team:{id:'TMADD000002',members:['U013','U012']}}); ok(!r.ok && /もう「後から」/.test(r.error),'member of another team blocked: '+r.error);
r=pt('U013','TOLD0000001',{team:{id:'TMADD000002',members:['U013'],grade:'その他',rank:'11'}}); ok(!r.ok,'rank over count');
r=pt('U013','T001',{team:{members:['U013']}}); ok(!r.ok && /終わった/.test(r.error),'future tournament blocked: '+r.error);
r=pr('U010',Object.assign(copy(e1),{removed:[],teams:[]})); ok(r.ok && A('board',['TOLD0000001']).data.record.teams.length===3,'editing keeps teams others added');
r=pr('U010',Object.assign(copy(e1),{removed:['TMOLD000001','TMOLD000003','TMADD000001'],teams:[]})); ok(!r.ok,'cannot remove every team');
db.update('teams',p1,{createdAt:'2020-04-20 10:00:00'}); // 大会の前にボードで作ったチーム
r=pt('U014','TPAST00001',{team:{id:'TMADD000003',name:'丙',members:['U014'],grade:'棄権'}}); b=A('board',['TPAST00001','U014']).data; ok(r.ok && !b.tournament.archive && b.record.teams.find(x=>x.id==='TMADD000003').canEdit,'add to a normal past tournament');
r=pt('U006','TPAST00001',{team:{id:p1,name:'甲',members:['U006']}}); ok(!r.ok,'board team stays fixed afterwards');
// 管理者が大会だけをまとめて追加し、出た人があとから成績を入れる
const admin=db.all('users').find(u=>u.role==='管理者').id, addT=(u,x)=>A('addPastTournaments',[u,x]);
const items=[{id:'TBULK000001',name:'一括A',date:'2017-05-01',format:'チーム',teamCount:'１２'},{id:'TBULK000002',name:'一括B',date:'2017-06-01',format:'ペア'},{id:'TBULK000003',name:'一括 A',date:'2017-05-01',format:'チーム'},
 {id:'TBULK000004',name:'未来',date:'2099-01-01',format:'個人'},{id:'TBULK000005',name:'',date:'2017-07-01',format:'個人'},{id:'TBULK000006',name:'日付なし',date:'',format:'個人'},{id:'TBULK000007',name:'一括C',date:'2017-08-01',format:'個人',teamCount:'0'}];
r=addT('U012',items); ok(!r.ok && /管理者/.test(r.error),'only admin adds many');
r=addT(admin,items); ok(r.ok && r.data.added.join()==='TBULK000001,TBULK000002' && r.data.failed.map(x=>x.id.slice(-1)).join()==='3,4,5,6,7','bad rows do not stop good rows '+JSON.stringify(r.data||r.error));
b=A('board',['TBULK000001','U012']).data; ok(b.tournament.archive && b.tournament.status==='終了' && b.record.teamCount==='12' && !b.record.teams.length,'added without teams');
c0=cnt(); r=addT(admin,items.slice(0,2)); ok(r.ok && r.data.added.length===2 && cnt()===c0,'resend does not duplicate');
ok(!addT(admin,Array.from({length:51},()=>items[0])).ok && !addT(admin,[]).ok,'limits');
r=pt('U012','TBULK000001',{team:{id:'TMBULK00001',members:['U012','U013'],guests:[],grade:'ベスト8'}}); b=A('bootstrap',['U012']).data.tournaments.find(x=>x.id==='TBULK000001'); ok(r.ok && b.record.archive && b.record.recorded===1 && b.record.teams[0].mine,'participant records on it '+(r.error||''));
r=pr(admin,{id:'TBULK000002',name:'一括B改',date:'2017-06-01',format:'ペア',venue:'公園',teams:[],removed:[]}); ok(r.ok && A('board',['TBULK000002']).data.tournament.venue==='公園','edit a tournament with no teams '+(r.error||''));
r=pr(admin,{id:'TBULK000002',name:'一括B改',date:'2017-06-01',format:'個人',teams:[],removed:[]}); ok(r.ok && A('board',['TBULK000002']).data.tournament.format==='個人','change format with no teams '+(r.error||''));
r=addT(admin,[{id:'TBULK000011',name:'リンク付',date:'2017-09-01',format:'個人',links:[{name:'',url:'https://example.com/a'}]},{id:'TBULK000012',name:'リンク変',date:'2017-09-02',format:'個人',links:[{name:'',url:'example'}]}]);
ok(r.ok && r.data.added.join()==='TBULK000011' && /https/.test(r.data.failed[0].error) && A('board',['TBULK000011']).data.tournament.links[0].url==='https://example.com/a','bulk add with a link '+JSON.stringify(r.data||r.error));
r=A('saveResults',[admin,'TBULK000011',{links:[{name:'',url:'https://example.com/a'},{name:'',url:'https://example.com/b'}]}]); b=A('board',['TBULK000011']).data; ok(r.ok && b.tournament.links.length===2 && b.tournament.archive && b.tournament.status==='終了','admin adds a link with no teams '+(r.error||''));
// 1回戦敗退・2回戦敗退
r=pr('U010',{id:'TROUND00001',name:'回戦',date:'2016-05-01',format:'個人',teams:[{members:['U003'],grade:'予選敗退'},{members:['U004'],grade:'1回戦敗退'},{members:['U005'],grade:'2回戦敗退'},{members:['U006'],grade:'ベスト16'},{members:['U007'],grade:'準決勝敗退'},{members:['U008'],grade:'3位'}]});
ok(r.ok && A('board',['TROUND00001']).data.record.teams.map(x=>x.grade).join()==='3位,準決勝敗退,ベスト16,2回戦敗退,1回戦敗退,予選敗退','round grades are saved and sorted '+(r.error||''));
// リンクは誰でも足せる
const al=(u,x)=>A('addLink',[u,'TBULK000002',x]), lk=()=>A('board',['TBULK000002']).data.tournament.links.map(l=>l.name+'|'+l.url).join();
r=al('U012',{name:'',url:'https://e.com/1'}); ok(r.ok && lk()==='|https://e.com/1','anyone adds a link '+(r.error||lk()));
r=al('U013',{name:'結果',url:'https://e.com/1'}); ok(r.ok && lk()==='結果|https://e.com/1','name an unnamed link');
ok(!al('U012',{name:'別名',url:'https://e.com/1'}).ok && al('U012',{name:'結果',url:'https://e.com/1'}).ok && al(admin,{name:'対戦表',url:'https://e.com/1'}).ok && lk()==='対戦表|https://e.com/1','only managers rename, resend is safe');
ok(!al('U012',{name:'x',url:''}).ok && !al('U012',{name:'',url:''}).ok && !al('U012',{name:'',url:'javascript:alert(1)'}).ok && !al('NOBODY',{url:'https://e.com/2'}).ok,'bad links are refused');
al('U012',{url:'https://e.com/2'}); al('U012',{url:'https://e.com/3'}); ok(!al('U012',{url:'https://e.com/4'}).ok && lk().split(',').length===3,'three links at most');
ok(!A('saveResults',['U012','TBULK000002',{links:[]}]).ok,'others still cannot remove links');
// 中位・下位トーナメント
r=pr('U010',{id:'TBRACK00001',name:'下位あり',date:'2016-06-01',format:'個人',teams:[{id:'TMBRK000001',members:['U003'],grade:'予選敗退',bracket:'中位'},{members:['U004'],grade:'優勝',bracket:'下位'},{members:['U005'],grade:'準優勝',bracket:'中位'},{members:['U006'],grade:'1回戦敗退',bracket:''},{members:['U007'],grade:'優勝',bracket:'中位',rank:'17'},{id:'TMBRK000006',members:['U008'],grade:'優勝',bracket:''}]});
b=A('board',['TBRACK00001']).data; const bt=()=>A('board',['TBRACK00001']).data.record.teams.map(x=>x.bracket+x.grade+x.rank).join();
ok(r.ok && bt()==='優勝1,1回戦敗退,中位優勝17,中位準優勝,下位優勝,予選敗退','brackets are saved and sorted '+(r.error||bt()));
const low=b.record.teams.find(x=>x.bracket==='下位').id;
r=A('saveResults',['U004','TBRACK00001',{results:[{teamId:low,grade:'ベスト4',rank:'',note:''}]}]); ok(r.ok && /下位ベスト4/.test(bt()),'old screen keeps the bracket '+(r.error||bt()));
r=A('saveResults',['U004','TBRACK00001',{results:[{teamId:low,grade:'優勝',bracket:'',rank:'',note:''}]}]); ok(r.ok && !/下位/.test(bt()) && /優勝1,優勝1/.test(bt()),'back to the main bracket '+bt());
ok(!A('saveResults',['U004','TBRACK00001',{results:[{teamId:low,grade:'優勝',bracket:'謎',rank:'',note:''}]}]).ok,'unknown bracket is refused');
// 招待（ペア戦は T002、チーム戦は T001 とは別に新しく作る）
{
  const d=new ctx.MemoryDb(); ctx.seedSample_(d,new Date());
  const I=(n,...a)=>ctx.demoApi(d,n,a), B=(tid,u)=>I('board',tid,u).data, inbox=u=>I('bootstrap',u).data.invites;
  const st=id=>d.all('invites').find(x=>x.id===id).status;
  const team=(u,tid)=>I('createTeam',u,tid,'').data.teamId;
  const inv=(u,tm,to,msg)=>I('inviteMember',u,tm,to,msg||'');
  const p1=team('U001','T002');
  r=inv('U001',p1,'U012','=一緒に'); const i1=r.data.inviteId;
  ok(r.ok && B('T002','U001').teams[0].count===1 && inbox('U012').length===1 && inbox('U012')[0].message==='一緒に','invite waits for the answer '+(r.error||''));
  ok(B('T002','U012').me.invites[0].byName==='あかさたな' && B('T001','U012').me.invites.length===0,'invite shows on its own board');
  ok(B('T002','U001').teams[0].invites.length===1 && B('T002','U012').teams[0].invites.length===0 && B('T002','U002').teams[0].invites.length===0 && inbox('U002').length===0,'only the team sees who is invited, not even an admin');
  ok(!inv('U001',p1,'U012').ok && !inv('U002',p1,'U005').ok && !inv('U001',p1,'U001').ok,'no double invite, members only');
  ok(!I('answerInvite','U002',i1,true).ok && !I('cancelInvite','U002',i1).ok,'others cannot answer or cancel');
  const i2=inv('U001',p1,'U005').data.inviteId, i3=inv('U001',p1,'U006').data.inviteId;
  r=I('answerInvite','U005',i2,false); ok(r.ok && st(i2)==='見送り' && B('T002','U005').me.intent==='' && B('T002','U001').teams[0].invites.some(x=>x.name==='田中'&&x.status==='見送り'),'decline keeps the answer');
  ok(!I('answerInvite','U005',i2,true).ok,'cannot answer twice');
  // 1人で募集中の人も招待でき、参加すると1人のチームは解散する
  const p2=team('U012','T002'), i4=inv('U012',p2,'U007').data.inviteId;
  r=inv('U012',p2,'U001'); ok(!r.ok && /届いている/.test(r.error),'mutual invite points to the first one: '+r.error);
  ok(!I('addMember','U001',p1,'U012').ok,'direct add still refuses someone with a team');
  r=I('answerInvite','U012',i1,true); let v=B('T002','U012');
  ok(r.ok && r.data.confirmed && v.teams.length===1 && v.teams[0].status==='確定' && v.teams[0].count===2 && v.me.intent==='出る','accept confirms the pair '+(r.error||''));
  ok(st(i1)==='参加' && st(i3)==='募集終了' && st(i4)==='募集終了','other invites end');
  ok(B('T002','U006').me.endedInvites.join()==='あかさたな' && inbox('U006').length===0 && /終わりました/.test(I('answerInvite','U006',i3,true).error),'late answer is told it ended');
  // チームがなくても招待でき、自分のチームが一緒にできる
  const n=()=>d.all('teams').length, n0=n();
  ok(!I('inviteWithNewTeam','U003','T002','U012','').ok && !I('inviteWithNewTeam','U003','T002','U003','').ok && !I('inviteWithNewTeam','U003','T003','U004','').ok && n()===n0,'refused invite leaves no team behind');
  r=I('inviteWithNewTeam','U003','T002','U004','やろう','TMNEWTEAM001','INEWINV0001'); v=B('T002','U003');
  ok(r.ok && r.data.teamId==='TMNEWTEAM001' && r.data.inviteId==='INEWINV0001' && v.me.teamId==='TMNEWTEAM001' && v.me.intent==='出る' && inbox('U004')[0].byName==='鈴木','invite without a team makes one '+(r.error||''));
  r=I('inviteWithNewTeam','U004','T002','U003',''); ok(!r.ok && /届いている/.test(r.error) && n()===n0+1,'mutual invite without a team');
  ok(!I('inviteWithNewTeam','U003','T002','U005','').ok,'someone with a team uses that team');
  I('answerInvite','U004','INEWINV0001',false); ok(B('T002','U003').me.teamId==='TMNEWTEAM001','team stays after a decline');
  // チーム戦（3〜4人）
  const tm=(u,o)=>I('createTournament',u,Object.assign({name:'招待テスト',date:d.all('tournaments')[1].date.replace(/^\d+/,y=>+y+1),format:'チーム',min:3,max:4},o)).data.tournamentId;
  const t1=tm('U001'), t2=tm('U001',{name:'同じ日'}), a=team('U001',t1), c=team('U002',t2);
  const a3=inv('U001',a,'U003').data.inviteId, c3=inv('U002',c,'U003').data.inviteId, a4=inv('U001',a,'U004').data.inviteId, a5=inv('U001',a,'U005').data.inviteId, a6=inv('U001',a,'U006').data.inviteId;
  ok(inbox('U003').length===2,'invites from two tournaments');
  r=I('answerInvite','U003',a3,true); ok(r.ok && !r.data.confirmed && st(c3)==='取消' && B(t1,'U003').teams[0].status==='募集中','joining cancels same-day invites, team stays open');
  ok(!inv('U002',c,'U003').ok,'cannot invite someone in a real team');
  r=I('addMember','U003',a,'U004'); ok(r.ok && st(a4)==='参加','direct add settles the invite');
  r=I('cancelInvite','U003',a6); ok(r.ok && st(a6)==='取消' && /取り消され/.test(I('answerInvite','U006',a6,true).error),'any member can cancel');
  I('addGuest','U001',a,'外の人'); ok(st(a5)==='募集終了' && !inv('U001',a,'U007').ok,'full team ends invites');
  const c7=inv('U002',c,'U007').data.inviteId; I('saveEntry','U007',t2,'出ない',''); ok(st(c7)==='見送り' && !inv('U002',c,'U007').ok,'answering no declines, and cannot be invited');
  const c8=inv('U002',c,'U008').data.inviteId; I('setTournamentStatus','U001',t2,'締切');
  ok(inbox('U008').length===0 && !I('answerInvite','U008',c8,true).ok && !inv('U002',c,'U009').ok,'closed tournament stops invites');
  I('setTournamentStatus','U001',t2,'受付中'); I('removeMember','U002',c,'U002'); ok(st(c8)==='募集終了','disbanding ends invites');
  const solo=I('saveEntry','U009','T003','出る',''); ok(solo.ok && !inv('U009',B('T003','U009').me.teamId,'U010').ok,'no invites in solo');
  const old=new ctx.MemoryDb({users:d.t.users}); ok(ctx.demoApi(old,'bootstrap',['U001']).data.invites.length===0,'data without the invites sheet still works');
}
console.log('log rows',db.all('log').length, 'fails',fails);
process.exit(fails?1:0);
