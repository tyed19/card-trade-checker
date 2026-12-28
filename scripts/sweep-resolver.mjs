import { resolveReading } from '../lib/vision-resolve.js';
import fs from 'fs';
for (const [file,lang] of [['data/catalog-en.json','en'],['data/catalog-ja.json','ja']]) {
  const rows = JSON.parse(fs.readFileSync(file,'utf8'));
  // sample: every row with letter-prefix localId + random 800 others
  const prefixed = rows.filter(r=>/^[A-Za-z]/.test(String(r.localId)));
  const rest = rows.filter(r=>!/^[A-Za-z]/.test(String(r.localId)));
  const sample = [...prefixed, ...rest.filter((_,i)=>i%Math.ceil(rest.length/800)===0)];
  let ok=0, wrong=[], retake=[];
  for (const r of sample) {
    const reading={isPokemonCard:true,language:lang,nameAsPrinted:r.name,englishName:lang==='ja'?r.name:null,
      collectorNumber:String(r.localId),setTotal:r.setTotal||null,setCode:r.setId,
      rarityAsPrinted:r.rarity||null,readable:{name:true,number:true,setCode:true},variantClues:{},slab:null,notes:''};
    const res=resolveReading(reading);
    const top=res.candidates[0];
    if (res.confident && top && top.id===r.id) ok++;
    else if (res.confident && top) wrong.push(`${r.id} -> ${top.id}`);
    else retake.push(r.id);
  }
  console.log(file,'sample',sample.length,'prefixed',prefixed.length,'ok',ok,'wrong',wrong.length,'retake',retake.length);
  console.log(' wrong sample:',wrong.slice(0,15).join(' | '));
  console.log(' retake sample:',retake.slice(0,15).join(' | '));
  const byPrefix={};
  for (const id of [...wrong.map(w=>w.split(' ')[0]),...retake]) { const p=(id.match(/^[A-Za-z]+/)||['num'])[0]; byPrefix[p]=(byPrefix[p]||0)+1; }
  console.log(' fail prefixes:',JSON.stringify(byPrefix));
}
