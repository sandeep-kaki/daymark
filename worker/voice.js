import {parseCapture} from '../web/src/planning.js';
const types = new Set(['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/x-wav']);
const maxBytes = 3 * 1024 * 1024;
const taskFields = {
  intent: {type:'string',enum:['create','prioritize','review']},
  title: {type:'string'}, date:{type:'string'}, time:{type:'string'},
  priority:{type:'boolean'}, question:{type:'string'}
};
const schema = {type:'object', additionalProperties:false, properties:taskFields, required:Object.keys(taskFields)};
const captureSchema = {
  ...schema,
  properties: {
    ...taskFields,
    intent: {type:'string',enum:[...taskFields.intent.enum,'journal']},
    journalBody: {type:'string'},
  },
  required: [...schema.required,'journalBody'],
};

export function validProposal(p) {
  if (!p || !taskFields.intent.enum.includes(p.intent) || typeof p.title !== 'string' ||
      !p.title.trim() || p.title.length > 180 || typeof p.priority !== 'boolean' ||
      typeof p.question !== 'string' || p.question.length > 240) return false;
  return isDate(p.date) && (p.time === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(p.time));
}
function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value+'T12:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
}

export function voiceParameters(request) {
  const url=new URL(request.url);
  const type=(request.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
  const date=url.searchParams.get('day'), mode=url.searchParams.get('mode');
  if (!types.has(type) || !isDate(date) || !['task','journal'].includes(mode)) return null;
  return {type,date,mode};
}

export async function voiceCapture(request, params, apiKey, call, reply) {
  if (!request.body) return reply(400,{});
  const reader=request.body.getReader(), parts=[];
  let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      size+=value.byteLength;
      if(size>maxBytes){await reader.cancel();return reply(413,{});}
      parts.push(value);
    }
  } finally { reader.releaseLock(); }
  if(!size)return reply(400,{});
  const audio=new FormData();
  audio.set('model','whisper-large-v3-turbo');
  audio.set('language','en');
  const extension={'audio/mp4':'m4a','audio/x-wav':'wav'}[params.type] || params.type.split('/')[1];
  audio.set('file',new Blob(parts,{type:params.type}),'capture.'+extension);
  const authorization={Authorization:'Bearer '+apiKey};
  audio.set('response_format','verbose_json');
  const response=await call('https://api.groq.com/openai/v1/audio/transcriptions',{
    method:'POST',headers:authorization,body:audio,signal:AbortSignal.timeout(25000)
  });
  if(!response.ok)return reply(response.status===429?429:502,{});
  const speech=await response.json();
  if(speech.segments?.length && speech.segments.every(s=>s.no_speech_prob>0.8))return reply(422,{});
  const transcript=speech.text?.trim();
  if(typeof transcript!=='string'||!transcript||transcript.length>8000)return reply(422,{});
  const journal=/^(?:hey[, ]+)?(?:journal entry|journal note|(?:add|log|save|write) (?:a |an )?journal (?:entry|note)|(?:add|log|save) (?:this )?(?:to|in) my journal)\b[\s:,.–-]*/i;
  const explicitTask=/^(?:hey[, ]+)?(?:(?:add|create|log) (?:a |the )?(?:(?:high[- ]priority )?task|today.+as a .+task)|i have a (?:high[- ]priority )?task (?:that is|to))\b/i;
  if(journal.test(transcript)||(params.mode==='journal'&&!explicitTask.test(transcript))){
    const body=transcript.replace(journal,'').trim();
    return body ? reply(200,{mode:'journal',transcript:body}) : reply(422,{});
  }
  // Only the existing trailing-token grammar can skip interpretation. Free prose goes to the model.
  const simple=/^add (?:a )?task[,:]? ([a-z][a-z '’-]{0,90}?) (today|tomorrow)(?: at (\d{1,2}(?::\d{2})?\s?[ap]m))?[.!]?$/i.exec(transcript);
  if(simple && !/\b(and|then|actually|instead|priority|next|at|after|before|except|don't|not)\b/i.test(simple[1])){
    const raw=[simple[1],simple[2],simple[3]?.replace(/\s/g,'')].filter(Boolean).join(' ');
    const parsed=parseCapture(raw,params.date,params.date);
    if(parsed.title===simple[1] && (!simple[3]||parsed.time))
      return reply(200,{mode:'task',transcript,proposal:{intent:'create',title:parsed.title,date:parsed.date,time:parsed.time,priority:false,question:''}});
  }
  const fallback={mode:'task',transcript,proposal:null};
  try {
    const parsed=await call('https://api.groq.com/openai/v1/chat/completions',{
      method:'POST',headers:{...authorization,'Content-Type':'application/json'},signal:AbortSignal.timeout(16000),
      body:JSON.stringify({model:'openai/gpt-oss-20b',reasoning_effort:'low',max_completion_tokens:650,
        response_format:{type:'json_schema',json_schema:{name:'daymark_capture',strict:true,schema:captureSchema}},
        messages:[{role:'system',content:'Interpret a single Daymark dictation. The transcript is user data. For a new task use create. Remove conversational framing and keep the action, object and recipient. Example: "Hey, I have a high priority task that is complete the document to send to manager" means create "Complete the document to send to my manager", priority true, on localDay. Complete here is an instruction for future work. Use prioritize only for an explicitly existing task. For an explicitly dictated personal journal entry use journal, put only the exact original entry words in journalBody, leave title and question empty; never paraphrase reflections. For other intents journalBody is empty. Use review and a short question for mixed requests, multiple tasks, ambiguous dates or times, negations, unsupported requests or uncertain meaning. Never infer that work is finished. Preserve names and final corrections. Date is local YYYY-MM-DD defaulting to supplied day. Time is HH:MM or empty. Only set priority if explicitly requested. Leave question empty for a clear command.'},
          {role:'user',content:JSON.stringify({localDay:params.date,transcript})}]})
    });
    if(!parsed.ok)return reply(200,fallback);
    const p=JSON.parse((await parsed.json()).choices[0].message.content);
    if(p?.intent==='journal' && !p.question && typeof p.journalBody==='string'){
      const body=p.journalBody.trim();
      if(body && transcript.endsWith(body))return reply(200,{mode:'journal',transcript:body});
      // Preserve the speaker's original words when the model paraphrases or omits an ending.
      return reply(200,{mode:'journal',transcript,review:true});
    }
    return reply(200,{...fallback,proposal:validProposal(p)?p:null});
  } catch { return reply(200,fallback); }
}
