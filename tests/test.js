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
// confirm with too few
let r=A('setTeamConfirmed',['U006',b.teams[1].id,true]); ok(!r.ok && /あと1人/.test(r.error),'cannot confirm 2/3: '+r.error);
// non-leader add
r=A('addMember',['U008',b.teams[1].id,'U009']); ok(!r.ok,'non-leader cannot add');
r=A('addMember',['U006',b.teams[1].id,'U008'],{tid:'T001',userId:'U006'}); ok(r.ok && r.board.groups.seeking.length===1,'leader adds seeking member');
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
ok(b.teams.length===1&&b.teams[0].status==='確定'&&b.me.teamId,'solo auto-confirmed');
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
console.log('log rows',db.all('log').length, 'fails',fails);
process.exit(fails?1:0);
