import{r as e}from"./rolldown-runtime-7uEFuYyFw.js";import{n as t,t as n}from"./jsx-runtime-ktrHrOdh4.js";import{E as i}from"./helix-443250c5.js";var a=e(t()),o=n();
const LOCAL_ID=()=>`note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,8)}`;
async function call(route,body){let r=await fetch(`./api/${route}`,{method:`POST`,headers:{"Content-Type":`application/json`},body:JSON.stringify(body||{})}),j=await r.json().catch(()=>null);if(!r.ok||!j||j.ok===!1){let err=Error(String(j&&j.error||`Request failed (${r.status})`));err.status=r.status;throw err}return j}
const BTN=`mt-2 px-4 py-2 bg-[#d4d4d4]/15 text-[#d4d4d4] text-xs rounded-lg hover:bg-[#d4d4d4]/25 transition disabled:opacity-40`;
function s({notes:e,setNotes:t,onClose:n}){
  let[s,c]=(0,a.useState)(``),[l,u]=(0,a.useState)(``),[d,f]=(0,a.useState)(`unknown`),[p,m]=(0,a.useState)(``),[h,g]=(0,a.useState)(!1);
  (0,a.useEffect)(()=>{let alive=!0;fetch(`./api/notes`,{headers:{Accept:`application/json`}}).then(r=>r.ok?r.json():null).then(j=>{if(!alive)return;if(j&&j.ok&&Array.isArray(j.items)){t(j.items.map(x=>({id:x.id,text:x.text,ts:Number(x.ts)||Date.now()}))),f(`server`)}else f(`local`)}).catch(()=>{alive&&f(`local`)});return()=>{alive=!1}},[]);
  let add=async()=>{let text=s.trim();if(!text)return;m(``);if(d!==`local`){g(!0);try{let j=await call(`notes/add`,{text}),note=j.note||{id:LOCAL_ID(),text,ts:Date.now()};g(!1);f(`server`);t([{id:note.id,text:note.text,ts:Number(note.ts)||Date.now()},...e]);c(``);return}catch(err){g(!1);if(d===`server`){m(String(err.message||`Could not save the note.`));return}f(`local`)}}t([{id:LOCAL_ID(),text,ts:Date.now()},...e]);c(``)};
  let del=async id=>{m(``);if(d!==`local`){try{await call(`notes/delete`,{id});f(`server`);t(e.filter(x=>x.id!==id));return}catch(err){if(d===`server`&&err.status!==404){m(String(err.message||`Could not delete the note.`));return}f(`server`);t(e.filter(x=>x.id!==id));return}}t(e.filter(x=>x.id!==id))};
  let shown=e.filter(x=>!l||x.text.toLowerCase().includes(l.toLowerCase()));
  return (0,o.jsxs)(i,{title:`Notes`,onClose:n,children:[
    (0,o.jsxs)(`div`,{className:`p-4 border-b border-[#20262f]`,children:[
      (0,o.jsx)(`textarea`,{value:s,onChange:x=>c(x.target.value),placeholder:`Jot it down…`,rows:3,className:`w-full bg-[#10141a] border border-[#20262f] rounded-lg px-3 py-2 text-sm text-[#f1f3f5] outline-none focus:border-[#d4d4d4]/50 resize-none`}),
      (0,o.jsx)(`button`,{onClick:add,disabled:!s.trim()||h,className:BTN,children:`+ Save note`})
    ]}),
    (0,o.jsx)(`div`,{className:`px-3 py-2 border-b border-[#20262f]`,children:(0,o.jsx)(`input`,{value:l,onChange:x=>u(x.target.value),placeholder:`Search…`,className:`w-full bg-[#10141a] border border-[#20262f] rounded-md px-2 py-1 text-[12px] text-[#f1f3f5] outline-none`})}),
    p&&(0,o.jsx)(`div`,{className:`px-4 pt-2 text-[11px] text-red-400`,children:p}),
    (0,o.jsxs)(`div`,{className:`p-3 space-y-2`,children:[
      shown.length===0&&(0,o.jsx)(`div`,{className:`text-center text-[13px] text-[#4a515c] py-8`,children:`No notes yet.`}),
      shown.map(x=>(0,o.jsxs)(`div`,{className:`group rounded-lg border border-[#20262f] bg-[#0d1117] px-3 py-2`,children:[
        (0,o.jsx)(`div`,{className:`text-sm text-[#e6edf3] whitespace-pre-wrap break-words`,children:x.text}),
        (0,o.jsxs)(`div`,{className:`mt-2 flex items-center justify-between`,children:[
          (0,o.jsx)(`span`,{className:`text-[10px] text-[#626a75]`,children:new Date(x.ts).toLocaleString(void 0,{month:`short`,day:`numeric`,hour:`2-digit`,minute:`2-digit`})}),
          (0,o.jsx)(`button`,{onClick:()=>del(x.id),className:`text-[10px] text-[#626a75] hover:text-red-400 transition`,children:`Delete`})
        ]})
      ]},x.id))
    ]})
  ]})
}
export{s as default};
