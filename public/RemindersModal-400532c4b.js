import{r as e}from"./rolldown-runtime-7uEFuYyFw.js";import{n as t,t as n}from"./jsx-runtime-ktrHrOdh4.js";import{E as i}from"./helix-443250c5.js";var a=e(t()),o=n();
const LOCAL_ID=()=>`rem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`;
const TZ=()=>{try{return Intl.DateTimeFormat().resolvedOptions().timeZone||``}catch{return``}};
async function call(route,body){let r=await fetch(`./api/${route}`,{method:`POST`,headers:{"Content-Type":`application/json`},body:JSON.stringify(body||{})}),j=await r.json().catch(()=>null);if(!r.ok||!j||j.ok===!1){let err=Error(String(j&&j.error||`Request failed (${r.status})`));err.status=r.status;throw err}return j}
function pad(e){return String(e).padStart(2,`0`)}
function defaultWhen(){let e=new Date(Date.now()+6e5);e.setSeconds(0,0);return`${e.getFullYear()}-${pad(e.getMonth()+1)}-${pad(e.getDate())}T${pad(e.getHours())}:${pad(e.getMinutes())}`}
const BTN=`px-4 py-2 bg-[#d4d4d4]/15 text-[#d4d4d4] text-xs rounded-lg hover:bg-[#d4d4d4]/25 transition disabled:opacity-40`;
function c({reminders:e,setReminders:t,onClose:n}){
  let[c,l]=(0,a.useState)(``),[u,d]=(0,a.useState)(defaultWhen()),[f,p]=(0,a.useState)(`unknown`),[m,h]=(0,a.useState)(``),[g,_]=(0,a.useState)(!1);
  let sortRows=rows=>[...rows].sort((x,y)=>x.at-y.at);
  (0,a.useEffect)(()=>{let alive=!0;fetch(`./api/reminders`,{headers:{Accept:`application/json`}}).then(r=>r.ok?r.json():null).then(j=>{if(!alive)return;if(j&&j.ok&&Array.isArray(j.items)){t(sortRows(j.items.map(x=>({id:x.id,text:x.text,at:Number(x.at)||Date.now(),done:!!x.done})))),p(`server`)}else p(`local`)}).catch(()=>{alive&&p(`local`)});return()=>{alive=!1}},[]);
  let add=async()=>{let text=c.trim(),at=new Date(u).getTime();if(!text||!Number.isFinite(at)||Number.isNaN(at))return;h(``);if(f!==`local`){_(!0);try{let j=await call(`reminders/add`,{text,at:new Date(at).toISOString(),timezone:TZ()}),r=j.reminder||{id:LOCAL_ID(),text,at,done:!1};_(!1);p(`server`);t(sortRows([...e,{id:r.id,text:r.text,at:Number(r.at)||at,done:!!r.done}]));l(``);d(defaultWhen());return}catch(err){_(!1);if(f===`server`){h(String(err.message||`Could not set the reminder.`));return}p(`local`)}}t(sortRows([...e,{id:LOCAL_ID(),text,at,done:!1}]));l(``);d(defaultWhen())};
  let done=async id=>{h(``);if(f!==`local`){try{await call(`reminders/done`,{id});p(`server`);t(e.map(x=>x.id===id?{...x,done:!0}:x));return}catch(err){if(f===`server`&&err.status!==404){h(String(err.message||`Could not update the reminder.`));return}p(`server`);t(e.map(x=>x.id===id?{...x,done:!0}:x));return}}t(e.map(x=>x.id===id?{...x,done:!0}:x))};
  let del=async id=>{h(``);if(f!==`local`){try{await call(`reminders/delete`,{id});p(`server`);t(e.filter(x=>x.id!==id));return}catch(err){if(f===`server`&&err.status!==404){h(String(err.message||`Could not delete the reminder.`));return}p(`server`);t(e.filter(x=>x.id!==id));return}}t(e.filter(x=>x.id!==id))};
  let fmt=at=>new Date(at).toLocaleString(void 0,{weekday:`short`,month:`short`,day:`numeric`,hour:`2-digit`,minute:`2-digit`});
  let open=e.filter(x=>!x.done),closed=e.filter(x=>x.done);
  return (0,o.jsxs)(i,{title:`Reminders`,onClose:n,children:[
    (0,o.jsxs)(`div`,{className:`p-4 border-b border-[#20262f] space-y-3`,children:[
      (0,o.jsx)(`input`,{value:c,onChange:x=>l(x.target.value),placeholder:`Remind me to…`,className:`w-full bg-[#10141a] border border-[#20262f] rounded-md px-3 py-2 text-[13px] text-[#f1f3f5] outline-none focus:border-[#d4d4d4]/50`}),
      (0,o.jsx)(`input`,{type:`datetime-local`,value:u,onChange:x=>d(x.target.value),className:`w-full bg-[#10141a] border border-[#20262f] rounded-md px-3 py-2 text-[13px] text-[#f1f3f5] outline-none`}),
      (0,o.jsx)(`button`,{onClick:add,disabled:!c.trim()||g,className:BTN,children:`+ Set reminder`})
    ]}),
    m&&(0,o.jsx)(`div`,{className:`px-4 pt-2 text-[11px] text-red-400`,children:m}),
    (0,o.jsxs)(`div`,{className:`p-3 space-y-2`,children:[
      (0,o.jsxs)(`div`,{className:`text-[10px] uppercase tracking-[2px] text-[#626a75] px-1`,children:[`Upcoming`,open.length?` (${open.length})`:``]}),
      open.length===0&&(0,o.jsx)(`div`,{className:`text-center text-[13px] text-[#4a515c] py-4`,children:`Nothing scheduled.`}),
      open.map(x=>(0,o.jsxs)(`div`,{className:`flex items-center justify-between gap-2 rounded-lg border border-[#20262f] bg-[#0d1117] px-3 py-2`,children:[
        (0,o.jsxs)(`div`,{className:`min-w-0`,children:[
          (0,o.jsx)(`div`,{className:`text-[13px] text-[#e6edf3] break-words`,children:x.text}),
          (0,o.jsx)(`div`,{className:`text-[10px] text-[#626a75] mt-0.5`,children:fmt(x.at)})
        ]}),
        (0,o.jsxs)(`div`,{className:`flex items-center gap-2 shrink-0`,children:[
          (0,o.jsx)(`button`,{onClick:()=>done(x.id),className:`text-[10px] text-[#9aa4af] hover:text-[#d4d4d4] transition`,"aria-label":`Mark done`,children:`Done`}),
          (0,o.jsx)(`button`,{onClick:()=>del(x.id),className:`text-[#626a75] hover:text-red-400 transition`,"aria-label":`Delete`,children:`✕`})
        ]})
      ]},x.id)),
      closed.length>0&&(0,o.jsxs)(o.Fragment,{children:[
        (0,o.jsxs)(`div`,{className:`text-[10px] uppercase tracking-[2px] text-[#626a75] px-1 pt-3`,children:[`Done (`,closed.length,`)`]}),
        closed.map(x=>(0,o.jsxs)(`div`,{className:`flex items-center justify-between rounded-lg border border-[#20262f] bg-[#0d1117] px-3 py-2`,children:[
          (0,o.jsx)(`span`,{className:`text-[13px] text-[#626a75] line-through`,children:x.text}),
          (0,o.jsx)(`button`,{onClick:()=>del(x.id),className:`text-[#626a75] hover:text-red-400 transition text-[11px]`,children:`Delete`})
        ]},x.id))
      ]})
    ]})
  ]})
}
export{c as default};
