// Standalone demonstration. No SDK, real credentials or remote calls.
(() => {
  "use strict";
  const storageKey = "textbook-showcase-data";
  const day = 86400000;
  const uuid = n => "de000000-0000-4000-8000-" + String(n).padStart(12,"0");
  const iso = ms => new Date(ms).toISOString();
  const names = [
    "Андреева Вера Максимовна", "Белов Никита", "Ветрова Алиса", "Громов Денис Олегович",
    "Доронина Елена", "Ермаков Илья", "Зимина Ксения", "Исаев Матвей Петрович",
    "Ковалева Анна", "Лапин Савелий Андреевич", "Морозова Софья", "Некрасов Арсений",
    "Орлова Марина Викторовна", "Панов Фёдор", "Романова Дарья", "Сафронов Кирилл",
    "Тихонова Полина Сергеевна", "Устинов Тимофей", "Фомина Ольга", "Харитонов Артём Игоревич",
    "Цветкова Валерия", "Чернов Лев", "Широкова Алина", "Яковлев Глеб Алексеевич"
  ];
  const code = (i, revision) => "DEMO-" + String(i+1).padStart(2,"0") + "-" + String(revision).padStart(3,"0");

  function seed() {
    const now = Date.now();
    const profile = {user_id:uuid(1),full_name:"Ирина Васильевна Соколова",email:"teacher@example.invalid",
      created_at:iso(now-50*day)};
    const groups = [242,243,245].map((number,i) => ({
      id:uuid(101+i),name:"КСП "+number,join_code:code(i,1),
      created_at:iso(now-(46-i)*day),owner_id:profile.user_id
    }));
    // Preserve each student's index: the replay examples use it to identify attempts.
    const students = names.map((full_name,i) => ({
      user_id:uuid(201+i),full_name,group_id:groups[Math.floor(i/8)].id,
      email:"learner"+String(i+1).padStart(2,"0")+"@example.invalid",
      created_at:iso(now-(40-Math.floor(i/3))*day),joined_at:iso(now-30*day+i*60000)
    }));
    const feedback = [
      ["unclear","В ЛР2 я понял, почему 10 входит в диапазон. А как записать условие, если 20 уже не входит?",0,"new"],
      ["idea","Можно добавить к задачам на циклы таблицу значений переменных по шагам?",10,"new"],
      ["bug","На телефоне последняя строка примера в лекции про массивы уходит за край экрана.",17,"planned"],
      ["idea","Хотелось бы сравнить первую и исправленную попытки в одной таблице.",6,"done"]
    ].map(([category,message,student,status],i) => ({
      id:uuid(301+i),category,message,sender_name:students[student].full_name,status,
      topic_url:null,created_at:iso(now-(1+4*i)*3600000)
    }));
    const pending = ["Власов Алексей","Михайлова Юлия"].map((full_name,i) => ({
      user_id:uuid(401+i),full_name,email:"pending"+(i+1)+"@example.invalid",created_at:iso(now-i*3*day)
    }));
    return {version:1,profile,groups,students,feedback,pending};
  }

  window.createShowcaseData = () => {
    try {
      const data = JSON.parse(sessionStorage.getItem(storageKey));
      if (data?.version===1 && data.profile?.user_id===uuid(1) &&
          [data.groups,data.students,data.feedback,data.pending].every(Array.isArray) &&
          data.students.length===names.length && data.groups.length>=3) return data;
    } catch { /* An empty or unavailable store starts a fresh demonstration. */ }
    const data = seed();
    save(data);
    return data;
  };

  function save(data) {
    try { sessionStorage.setItem(storageKey,JSON.stringify(data)); }
    catch { /* In a browser without storage, keep changes in memory on this page. */ }
  }

  function directory(data) {
    const person = (p,role,confirmed) => ({
      id:p.user_id,full_name:p.full_name,email:p.email,created_at:p.created_at,confirmed,role
    });
    return [person(data.profile,"administrator",true),...data.students.map(p=>person(p,"student",true)),
      ...data.pending.map(p=>person(p,"student",false))];
  }

  function statistics(data) {
    const now = Date.now(), users = directory(data);
    const moscowDate = ms => iso(ms+3*3600000).slice(0,10);
    const daily = Array.from({length:14},(_,i) => {
      const date = moscowDate(now-(13-i)*day);
      return {date,count:users.filter(u=>moscowDate(Date.parse(u.created_at))===date).length};
    });
    const confirmed = users.filter(u=>u.confirmed).length;
    return {accounts:users.length,confirmed,unconfirmed:users.length-confirmed,
      groups:data.groups.length,group_members:data.students.filter(s=>s.group_id).length,
      generated_at:iso(now),timezone:"Europe/Moscow",daily,new_today:daily.at(-1).count,
      new_7_days:daily.slice(-7).reduce((sum,d)=>sum+d.count,0)};
  }

  function nameOf(raw,limit,error) {
    const name = typeof raw==="string" ? raw.trim() : "";
    if (name.length<2 || name.length>limit) throw Error(error);
    return name;
  }

  window.createShowcaseClient = (data,logout) => {
    let active = true;
    const listeners = new Set();
    const user = () => ({id:data.profile.user_id,email:data.profile.email,is_anonymous:false,
      email_confirmed_at:data.profile.created_at,user_metadata:{full_name:data.profile.full_name}});
    // The local session carries no token and cannot authenticate with the real service.
    const session = () => active ? {user:user()} : null;
    const request = async action => {
      try {
        if (!active) throw Error("AUTH_REQUIRED");
        return {data:action(),error:null};
      } catch (error) { return {data:null,error}; }
    };
    const auth = {
      onAuthStateChange(callback) {
        listeners.add(callback);
        callback("INITIAL_SESSION",session());
        return {data:{subscription:{unsubscribe:()=>listeners.delete(callback)}}};
      },
      getUser:()=>request(()=>({user:user()})),
      getSession:async()=>({data:{session:session()},error:null}),
      async signOut() {
        active=false;
        try { sessionStorage.removeItem(storageKey); } catch {}
        for (const callback of listeners) callback("SIGNED_OUT",null);
        listeners.clear();
        logout();
        return {data:null,error:null};
      }
    };

    function rpc(name,args={}) {
      return request(()=>{
        switch (name) {
          case "textbook_java_pilot_role": return "admin";
          case "textbook_java_pilot_roster":
            return data.students.filter(s=>s.group_id).map(({group_id,user_id})=>({group_id,user_id}));
          case "textbook_admin_statistics": return statistics(data);
          case "textbook_admin_users": {
            const query = (args.p_query||"").trim().toLowerCase();
            const page = args.p_page || 1;
            const users = directory(data)
              .filter(u=>(u.full_name+" "+u.email).toLowerCase().includes(query))
              .sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id));
            return {total:users.length,page,page_size:25,users:users.slice((page-1)*25,page*25)};
          }
          case "textbook_save_profile":
            data.profile.full_name=nameOf(args.p_full_name,100,"INVALID_NAME");
            save(data);
            return null;
          case "textbook_create_group": {
            const i=data.groups.length;
            const group={id:uuid(1001+i),name:nameOf(args.p_name,80,"INVALID_GROUP_NAME"),
              join_code:code(i,1),owner_id:data.profile.user_id,created_at:iso(Date.now())};
            data.groups.push(group);
            save(data);
            return group.id;
          }
          case "textbook_group_code": {
            const index=data.groups.findIndex(g=>g.id===args.p_group);
            if (index<0) throw Error("GROUP_ACCESS_DENIED");
            const group=data.groups[index];
            if (args.p_rotate) {
              group.join_code=code(index,Number(group.join_code.split("-").at(-1))+1);
              save(data);
            }
            return group.join_code;
          }
          default: {
            const result=window.demoLabs?.(name,args,data);
            if (result===undefined) throw Error("UNKNOWN_DEMO_RPC");
            return result;
          }
        }
      });
    }

    // Only the query operations used by account.js and admin.js are supported.
    function from(table) {
      const filters=[];
      let columns, sort, limit, single, update, remove=false, result;
      function execute() {
        let rows;
        switch (table) {
          case "textbook_administrators": rows=[{user_id:data.profile.user_id}]; break;
          case "textbook_profiles": rows=[data.profile,...data.students]; break;
          case "textbook_groups": rows=data.groups; break;
          case "textbook_memberships": rows=data.students.filter(s=>s.group_id); break;
          case "textbook_feedback": rows=data.feedback; break;
          default: throw Error("UNKNOWN_DEMO_TABLE");
        }
        rows=rows.filter(row=>filters.every(match=>match(row)));
        if (sort) rows.sort(sort);
        if (limit!==undefined) rows=rows.slice(0,limit);
        if (single==="maybe" && rows.length===0 && !update && !remove) return null;
        if ((single || update || remove) && rows.length!==1) throw Error("GROUP_ACCESS_DENIED");
        if (update || remove) {
          const row=rows[0];
          if (remove && table==="textbook_memberships") row.group_id=null;
          else if (update && table==="textbook_groups") row.name=nameOf(update.name,80,"INVALID_GROUP_NAME");
          else if (update && table==="textbook_feedback" && ["new","planned","done"].includes(update.status))
            row.status=update.status;
          else throw Error("UNSUPPORTED_DEMO_CHANGE");
          save(data);
        }
        if (!columns) return null;
        const values=rows.map(row=>Object.fromEntries(columns.map(key=>[key,row[key]])));
        return single ? values[0] : values;
      }
      return {
        select(list) { columns=list.split(",").map(key=>key.trim()); return this; },
        eq(key,value) { filters.push(row=>row[key]===value); return this; },
        in(key,values) { filters.push(row=>values.includes(row[key])); return this; },
        order(key,{ascending=true}={}) {
          sort=(a,b)=>String(a[key]).localeCompare(String(b[key]))*(ascending?1:-1);
          return this;
        },
        limit(n) { limit=n; return this; },
        single() { single="one"; return this; },
        maybeSingle() { single="maybe"; return this; },
        update(fields) { update=fields; return this; },
        delete() { remove=true; return this; },
        then(resolve,reject) { return (result??=request(execute)).then(resolve,reject); }
      };
    }
    return {auth,from,rpc};
  };
})();
