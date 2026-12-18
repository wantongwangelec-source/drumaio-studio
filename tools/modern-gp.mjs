import fs from 'node:fs';
import * as at from '@coderline/alphatab';
import JSZip from 'jszip';
const [input,output,format,title] = process.argv.slice(2);
(async()=>{
  const score = at.importer.ScoreLoader.loadScoreFromBytes(fs.readFileSync(input));
  score.title = title || score.title;
  for(const track of score.tracks)for(const staff of track.staves)for(const bar of staff.bars)for(const voice of bar.voices)for(const beat of voice.beats)if(beat.graceType)for(const note of beat.notes)if(note.percussionArticulation<0){note.percussionArticulation=note.fret;note.string=-1;note.fret=-1;}
  let bytes = new at.exporter.Gp7Exporter().export(score);
  // alphaTab 1.8.4 writes GM IDs into an indexed GPIF articulation table.
  // Repair the serialized references, rather than misreading a valid GP7 file.
  const exported=at.importer.ScoreLoader.loadScoreFromBytes(bytes), container=await JSZip.loadAsync(bytes);
  const xmlText=await container.file('Content/score.gpif').async('string');
  const table=exported.tracks[0].percussionArticulations;
  container.file('Content/score.gpif',xmlText.replace(/<InstrumentArticulation>([0-9]+)<\/InstrumentArticulation>/g,(_,id)=>{
    const index=table.findIndex(a=>a.id===Number(id));
    if(index<0)throw Error('Unknown percussion articulation');
    return `<InstrumentArticulation>${index}</InstrumentArticulation>`;
  }));
  bytes=await container.generateAsync({type:'uint8array'});
  if(format==='gpx') {
    const zip=await JSZip.loadAsync(bytes), entry=zip.file('Content/score.gpif');
    if(!entry) throw Error('GPIF missing');
    const xml=await entry.async('nodebuffer'), sectors=Math.ceil(xml.length/4096);
    if(sectors>980)throw Error('GPX exceeds filesystem sector limit');
    const data=Buffer.alloc((2+sectors)*4096);data.writeInt32LE(2,4096);data.write('score.gpif',4100);data.writeInt32LE(xml.length,4096+140);
    for(let i=0;i<sectors;i++)data.writeInt32LE(i+2,4096+148+4*i);
    xml.copy(data,8192);bytes=Buffer.concat([Buffer.from('BCFS'),data]);
  }
  const check=at.importer.ScoreLoader.loadScoreFromBytes(bytes);
  const snapshot=s=>s.tracks.flatMap(t=>t.staves.flatMap(st=>st.bars.flatMap((b,bi)=>b.voices.flatMap((v,vi)=>v.beats.flatMap(bt=>bt.notes.map(n=>[bi,vi,bt.displayStart,bt.duration,bt.tupletNumerator,bt.tupletDenominator,bt.graceType,t.percussionArticulations[n.percussionArticulation]?.outputMidiNumber??n.percussionArticulation,n.accentuated,n.isGhost]))))));
  if(JSON.stringify(snapshot(score))!==JSON.stringify(snapshot(check)))throw Error('GP readback differs');
  fs.writeFileSync(output,bytes);
})().catch(error=>{process.stderr.write(error.message);process.exitCode=1;});
