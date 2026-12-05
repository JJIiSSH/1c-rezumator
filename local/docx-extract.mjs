import {inflateRawSync} from 'node:zlib';

const MAX_COMPRESSED_BYTES=15_000_000;
const MAX_XML_BYTES=25_000_000;
const MAX_TEXT_CHARS=120_000;

function decodeXmlEntities(value){
 return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi,(_,entity)=>{
  const lower=entity.toLowerCase();
  if(lower==='amp')return '&';
  if(lower==='lt')return '<';
  if(lower==='gt')return '>';
  if(lower==='quot')return '"';
  if(lower==='apos')return "'";
  if(lower.startsWith('#x')){
   const code=Number.parseInt(lower.slice(2),16);
   return Number.isFinite(code)?String.fromCodePoint(code):'';
  }
  if(lower.startsWith('#')){
   const code=Number.parseInt(lower.slice(1),10);
   return Number.isFinite(code)?String.fromCodePoint(code):'';
  }
  return '';
 });
}

function xmlToText(xml){
 // Preserve paragraph/table-row breaks, line breaks, and tabs from WordprocessingML.
 const withBreaks=xml
  .replace(/<w:tab\b[^>]*\/>/g,'\t')
  .replace(/<w:(?:br|cr)\b[^>]*\/>/g,'\n')
  .replace(/<\/w:tc>/g,'\t')
  .replace(/<\/w:(?:p|tr)>/g,'\n');
 const parts=[];
 // Consume empty runs first so they cannot capture the next run's text.
 const textTag=/<w:t\b[^>]*\/>|<w:t\b[^>]*>([\s\S]*?)<\/w:t>|(\n|\t)/g;
 let match;
 while((match=textTag.exec(withBreaks))!==null){
  if(match[1]!==undefined)parts.push(decodeXmlEntities(match[1]));
  else if(match[2])parts.push(match[2]);
 }
 return parts
  .join('')
  .replace(/[ \t]+\n/g,'\n')
  .replace(/\n{3,}/g,'\n\n')
  .trim();
}

function readZipEntries(buffer){
 if(!Buffer.isBuffer(buffer)||buffer.length<22)throw new Error('Выберите корректный DOCX-файл');
 if(buffer.length>MAX_COMPRESSED_BYTES)throw new Error('DOCX-файл должен быть меньше 15 МБ');
 if(buffer.readUInt32LE(0)!==0x04034b50)throw new Error('Выберите корректный DOCX-файл');

 // Locate End of Central Directory record (EOCD, signature 0x06054b50).
 const minOffset=Math.max(0,buffer.length-65557);
 let eocd=-1;
 for(let i=buffer.length-22;i>=minOffset;i--){
  if(buffer.readUInt32LE(i)===0x06054b50){eocd=i;break;}
 }
 if(eocd<0)throw new Error('Не удалось прочитать структуру DOCX-файла');

 const entryCount=buffer.readUInt16LE(eocd+10);
 const cdSize=buffer.readUInt32LE(eocd+12);
 const cdOffset=buffer.readUInt32LE(eocd+16);
 if(cdOffset+cdSize>buffer.length)throw new Error('Повреждённый архив DOCX');

 const entries=new Map();
 let pos=cdOffset;
 for(let i=0;i<entryCount;i++){
  if(pos+46>buffer.length||buffer.readUInt32LE(pos)!==0x02014b50)break;
  const method=buffer.readUInt16LE(pos+10);
  const compSize=buffer.readUInt32LE(pos+20);
  const uncompSize=buffer.readUInt32LE(pos+24);
  const nameLen=buffer.readUInt16LE(pos+28);
  const extraLen=buffer.readUInt16LE(pos+30);
  const commentLen=buffer.readUInt16LE(pos+32);
  const localOffset=buffer.readUInt32LE(pos+42);
  const name=buffer.subarray(pos+46,pos+46+nameLen).toString('utf8');
  entries.set(name,{method,compSize,uncompSize,localOffset});
  pos+=46+nameLen+extraLen+commentLen;
 }
 return entries;
}

function extractEntry(buffer,entry){
 if(entry.uncompSize>MAX_XML_BYTES)throw new Error('DOCX-файл слишком большой для чтения');
 const off=entry.localOffset;
 if(off+30>buffer.length||buffer.readUInt32LE(off)!==0x04034b50)throw new Error('Повреждённый архив DOCX');
 const nameLen=buffer.readUInt16LE(off+26);
 const extraLen=buffer.readUInt16LE(off+28);
 const dataStart=off+30+nameLen+extraLen;
 const dataEnd=dataStart+entry.compSize;
 if(dataEnd>buffer.length)throw new Error('Повреждённый архив DOCX');
 const raw=buffer.subarray(dataStart,dataEnd);
 if(entry.method===0)return raw.toString('utf8');
 if(entry.method===8)return inflateRawSync(raw,{maxOutputLength:MAX_XML_BYTES}).toString('utf8');
 throw new Error('Неподдерживаемый метод сжатия в DOCX');
}

export function extractDocxText(buffer){
 const entries=readZipEntries(buffer);
 if(!entries.has('word/document.xml'))throw new Error('В файле нет содержимого документа Word (word/document.xml)');
 const orderedNames=[
  ...[...entries.keys()].filter(k=>/^word\/header\d*\.xml$/i.test(k)).sort(),
  'word/document.xml',
  ...[...entries.keys()].filter(k=>/^word\/footer\d*\.xml$/i.test(k)).sort()
 ];
 const sections=[];
 for(const name of orderedNames){
  const xml=extractEntry(buffer,entries.get(name));
  const text=xmlToText(xml);
  if(text)sections.push(text);
 }
 const text=sections.join('\n\n').slice(0,MAX_TEXT_CHARS).trim();
 if(!text)throw new Error('В DOCX не найден текст. Вставьте текст резюме вручную.');
 return text;
}
