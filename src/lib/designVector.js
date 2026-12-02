import { SaxesParser } from "saxes";
import svgpath from "svgpath";

export const VECTOR_LIMITS = { paths: 2000, knots: 100000, documentPaths: 5000, documentKnots: 250000 };
export const layerVisible = (layer, view = "composition") => layer.visibility?.[view === "layout" ? "overview" : "composition"] ?? layer.visible !== false;
export function vectorInputGeometry(width,height){const ratio=Math.min(1,4000/width,4000/height),contentWidth=Math.max(1,Math.round(width*ratio)),contentHeight=Math.max(1,Math.round(height*ratio));return {width,height,contentWidth,contentHeight,inputWidth:Math.max(256,contentWidth),inputHeight:Math.max(256,contentHeight)};}
const invalid = message => { throw new Error(`SVG shapes: ${message}`); };
const number = (value, fallback = 0) => value === undefined ? fallback : Number(value);
const multiply = (a,b) => [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];
function matrix(text = "") {
  // Let svgpath apply the full SVG transform grammar to a basis.
  const points=[];const path=svgpath('M0 0L1 0L0 1').transform(text).abs();
  path.iterate(s=>points.push(s.slice(-2)));
  if(path.err || points.flat().some(n=>!Number.isFinite(n)))invalid('invalid transform');
  return [points[1][0]-points[0][0],points[1][1]-points[0][1],points[2][0]-points[0][0],points[2][1]-points[0][1],...points[0]];
}
function color(value) {
  if(value==='none')return null;
  if(value==='black'||!value)return {r:0,g:0,b:0};
  if(value==='white')return {r:255,g:255,b:255};
  let match=/^#([\da-f]{3}|[\da-f]{6})$/i.exec(value);
  if(match){const hex=match[1].length===3?[...match[1]].map(x=>x+x).join(''):match[1];return {r:parseInt(hex.slice(0,2),16),g:parseInt(hex.slice(2,4),16),b:parseInt(hex.slice(4,6),16)};}
  match=/^rgb\(\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*\)$/.exec(value);
  if(match&&match.slice(1).every(x=>Number(x)<=255))return {r:Number(match[1]),g:Number(match[2]),b:Number(match[3])};
  invalid('only solid color fills are supported');
}
function primitive(tag,a){
  if(tag==='path')return a.d||'';
  const x=number(a.x),y=number(a.y),w=number(a.width),h=number(a.height);
  if(tag==='rect'){if(w<=0||h<=0)invalid('invalid rectangle');const rx=Math.min(w/2,number(a.rx,number(a.ry))),ry=Math.min(h/2,number(a.ry,number(a.rx)));if(rx<0||ry<0)invalid('invalid corner radius');if(rx&&ry)return `M${x+rx} ${y}h${w-2*rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h-2*ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}h${2*rx-w}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${2*ry-h}a${rx} ${ry} 0 0 1 ${rx} ${-ry}z`;return `M${x} ${y}h${w}v${h}h${-w}z`;}
  if(tag==='polygon'||tag==='polyline')return `M${a.points||''}z`;
  if(tag==='circle'||tag==='ellipse'){const cx=number(a.cx),cy=number(a.cy),rx=number(a.rx,number(a.r)),ry=number(a.ry,number(a.r));return `M${cx-rx} ${cy}a${rx} ${ry} 0 1 0 ${2*rx} 0a${rx} ${ry} 0 1 0 ${-2*rx} 0z`;}
  invalid(`unsupported ${tag}`);
}

// Produce one bounded representation for SVG rendering and Photoshop shapes.
export function normalizeVector(svg, { width, height, inputWidth = width, inputHeight = height, contentWidth = inputWidth, contentHeight = inputHeight, allowLinearGradients = false, useDocumentShapeBudget = false }) {
  if(svg.length>8*1024*1024)invalid('file too large');
  const maxPaths = useDocumentShapeBudget ? VECTOR_LIMITS.documentPaths : VECTOR_LIMITS.paths;
  const maxKnots = useDocumentShapeBudget ? VECTOR_LIMITS.documentKnots : VECTOR_LIMITS.knots;
  const shapes=[],stack=[];let root=false,knots=0;
  const gradients = new Map();
  const parser=new SaxesParser({xmlns:false});
  parser.on('doctype',()=>invalid('DOCTYPE is prohibited'));
  parser.on('processinginstruction',({target})=>{if(target!=='xml')invalid('processing instructions are prohibited');});
  parser.on('opentag',node=>{
    if(stack.length>=64)invalid('group nesting exceeds safe limits');
    const tag=node.name,a=node.attributes;
    if(Object.keys(a).some(key=>/^on/i.test(key)||/(?:^|:)href$|^src$/.test(key)))invalid('active content is prohibited');
    if(tag==='svg'){
      if(root)invalid('nested SVG is unsupported');root=true;
      if(a.stroke&&a.stroke!=='none'||a.filter||a.mask||a['clip-path']||a.style&&!/^\s*display\s*:\s*block\s*;?\s*$/i.test(a.style))invalid('unsupported SVG root effects');
      const vb=(a.viewBox||`0 0 ${a.width} ${a.height}`).trim().split(/[ ,]+/).map(Number);
      if(vb.length!==4||vb.some(n=>!Number.isFinite(n))||vb[2]<=0||vb[3]<=0)invalid('invalid viewBox');
      if(a.preserveAspectRatio!=='none'&&Math.abs(vb[2]/vb[3]-inputWidth/inputHeight)>.001)invalid('unsupported aspect-ratio mapping');
      const sx=inputWidth/vb[2]*width/contentWidth,sy=inputHeight/vb[3]*height/contentHeight;
      stack.push({matrix:multiply([sx,0,0,sy,-vb[0]*sx,-vb[1]*sy],matrix(a.transform)),viewport:vb.slice(2),fill:a.fill||'black',opacity:number(a.opacity,1),fillOpacity:number(a['fill-opacity'],1),rule:a['fill-rule']==='evenodd'?'even-odd':'non-zero'});return;
    }
    if(!stack.length)invalid('missing SVG root');
    const parent=stack.at(-1),state={...parent,inDefinitions:parent.inDefinitions||tag==='defs',matrix:multiply(parent.matrix,matrix(a.transform)),fill:a.fill??parent.fill,opacity:parent.opacity*number(a.opacity,1),fillOpacity:number(a['fill-opacity'],parent.fillOpacity),rule:a['fill-rule']==='evenodd'?'even-odd':a['fill-rule']==='nonzero'?'non-zero':parent.rule};
    if (allowLinearGradients && state.inDefinitions) {
      if (tag === 'linearGradient' && a.id) {
        state.gradient = { attributes: a, stops: [] };
        gradients.set(a.id, state.gradient);
      } else if (tag === 'stop' && parent.gradient) {
        if (parent.gradient.stops.length >= 4096) invalid('too many gradient stops');
        const position = gradientFraction(a.offset ?? '0');
        const opacity = gradientFraction(a['stop-opacity'] ?? '1');
        const stopColor = color(a['stop-color'] ?? 'black');
        if (!stopColor) invalid('unsupported gradient stop color');
        parent.gradient.stops.push({ position: Math.max(parent.gradient.stops.at(-1)?.position ?? 0, position), opacity, color: stopColor });
      }
    }
    if(state.inDefinitions){stack.push(state);return;}
    if(a.stroke&&a.stroke!=='none'||a['clip-path']||a.mask||a.filter||a.style)invalid('strokes, effects and styles must be expanded before shape export');
    stack.push(state);
    if(tag==='g'||tag==='title'||tag==='desc')return;
    const gradientId = allowLinearGradients && /^url\(#([^\s)]+)\)$/.exec(state.fill)?.[1];
    const fill = gradientId ? null : color(state.fill);
    if(!fill && !gradientId)return;
    const pathData=primitive(tag,a);if(pathData.length>2*1024*1024)invalid('path complexity exceeds safe limits');
    const path=svgpath(pathData).abs().unshort().unarc();
    let gradientSource;
    if (gradientId && !path.err) {
      gradientSource = { id: gradientId, matrix: state.matrix, viewport: state.viewport };
      if (gradients.get(gradientId)?.attributes.gradientUnits !== 'userSpaceOnUse') {
        const localSegments = [];
        path.iterate(segment => {
          if (localSegments.length >= maxKnots) invalid('path complexity exceeds safe limits');
          localSegments.push(segment);
        });
        gradientSource.bounds = pathBounds(bezierPaths(localSegments, state.rule));
      }
    }
    path.matrix(state.matrix).abs();
    if(path.err)invalid('invalid path');
    const segments=[];path.iterate(s=>{if(s.slice(1).some(n=>!Number.isFinite(n)||Math.abs(n)>1e8))invalid('invalid coordinates');segments.push(s);if(segments.length>maxKnots)invalid('path complexity exceeds safe limits');});
    const paths=bezierPaths(segments,state.rule);knots+=paths.reduce((sum,p)=>sum+p.knots.length,0);
    const opacity=state.opacity*state.fillOpacity;if(!Number.isFinite(opacity)||opacity<0||opacity>1)invalid('invalid opacity');
    shapes.push({fill,opacity,paths,d:path.toString(),gradientSource});
    if(shapes.length>maxPaths||knots>maxKnots)invalid('shape complexity exceeds export limits');
  });
  parser.on('closetag',()=>stack.pop());
  parser.write(svg).close();
  if(!root||!shapes.length)invalid('no supported filled shapes');
  let gradientStops = 0;
  for (const shape of shapes) {
    if (!shape.gradientSource) continue;
    const { id, ...geometry } = shape.gradientSource;
    const definition = gradients.get(id);
    gradientStops += definition?.stops.length ?? 0;
    if (gradientStops > maxKnots) invalid('gradient complexity exceeds export limits');
    Object.assign(shape, convertLinearGradient(definition, geometry, shape.paths));
    delete shape.gradientSource;
  }
  return {version:1,width,height,shapes,pathCount:shapes.length,knotCount:knots};
}

function gradientFraction(value) {
  value = value.trim();
  const result = value.endsWith('%') ? Number(value.slice(0, -1)) / 100 : Number(value);
  if (!Number.isFinite(result)) invalid('invalid gradient stop value');
  return Math.max(0, Math.min(1, result));
}

function gradientCoordinate(value, extent, userSpace) {
  const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(%|px)?$/i.exec(value.trim());
  if (!match || (match[2]?.toLowerCase() === 'px' && !userSpace)) invalid('unsupported linear gradient coordinate');
  const coordinate = match[2] === '%' ? Number(match[1]) * extent / 100 : Number(match[1]);
  if (!Number.isFinite(coordinate)) invalid('invalid linear gradient coordinate');
  return coordinate;
}

function pathBounds(paths) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  const include = (x, y) => {
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x); bottom = Math.max(bottom, y);
  };
  for (const { knots } of paths) {
    for (const [index, { points }] of knots.entries()) {
      include(points[2], points[3]);
      const next = knots[(index + 1) % knots.length].points;
      for (let axis = 0; axis < 2; axis++) {
        const p0 = points[2 + axis], p1 = points[4 + axis], p2 = next[axis], p3 = next[2 + axis];
        const a = -p0 + 3 * p1 - 3 * p2 + p3, b = p0 - 2 * p1 + p2, c = p1 - p0;
        const discriminant = b * b - a * c;
        const roots = a === 0 ? [-c / (2 * b)] : discriminant >= 0
          ? [(-b + Math.sqrt(discriminant)) / a, (-b - Math.sqrt(discriminant)) / a] : [];
        for (const t of roots) {
          if (t <= 0 || t >= 1 || !Number.isFinite(t)) continue;
          const extreme = ((a * t + 3 * b) * t + 3 * c) * t + p0;
          include(axis === 0 ? extreme : points[2], axis === 1 ? extreme : points[3]);
        }
      }
    }
  }
  return { left, top, width: right - left, height: bottom - top };
}

function convertLinearGradient(definition, geometry, paths) {
  if (!definition?.stops.length) invalid('missing inline linear gradient stops');
  const { attributes: a, stops } = definition;
  const userSpace = a.gradientUnits === 'userSpaceOnUse';
  if ((a.gradientUnits && !userSpace && a.gradientUnits !== 'objectBoundingBox') ||
      (a.spreadMethod && a.spreadMethod !== 'pad')) invalid('unsupported linear gradient geometry');
  const [width, height] = userSpace ? geometry.viewport : [1, 1];
  const x1 = gradientCoordinate(a.x1 ?? '0%', width, userSpace);
  const y1 = gradientCoordinate(a.y1 ?? '0%', height, userSpace);
  const dx = gradientCoordinate(a.x2 ?? '100%', width, userSpace) - x1;
  const dy = gradientCoordinate(a.y2 ?? '0%', height, userSpace) - y1;
  const first = stops[0], last = stops.at(-1);
  const solid = stop => ({ fill: stop.color, paintOpacity: stop.opacity });
  if (!dx && !dy) return solid(last);
  if (stops.length === 1) return solid(first);
  const box = geometry.bounds;
  const basis = userSpace ? geometry.matrix : multiply(geometry.matrix, [box.width, 0, 0, box.height, box.left, box.top]);
  const [m00, m10, m01, m11, tx, ty] = multiply(basis, matrix(a.gradientTransform));
  const determinant = m00 * m11 - m10 * m01;
  if (!determinant) return { fill: first.color, paintOpacity: 0 };

  // A gradient's rate of change transforms by the inverse transpose. Simply
  // transforming its endpoints gives the wrong direction with shear or nonuniform scale.
  const inverseLengthSquared = 1 / (dx * dx + dy * dy);
  const gx = (m11 * dx - m10 * dy) / determinant * inverseLengthSquared;
  const gy = (m00 * dy - m01 * dx) / determinant * inverseLengthSquared;
  const magnitude = Math.hypot(gx, gy);
  const ux = gx / magnitude, uy = gy / magnitude;
  const length = 1 / magnitude;
  const startX = m00 * x1 + m01 * y1 + tx, startY = m10 * x1 + m11 * y1 + ty;
  const coordinates = [startX, startY, startX + ux * length, startY + uy * length];
  if (coordinates.some(value => !Number.isFinite(value) || Math.abs(value) > 1e8)) invalid('linear gradient coordinates exceed export limits');

  const bounds = pathBounds(paths);
  if (!(bounds.width > 0 && bounds.height > 0)) return { fill: first.color, paintOpacity: 0 };
  const span = Math.abs(ux) * bounds.width + Math.abs(uy) * bounds.height;
  const distanceFromCenter = ux * (startX - bounds.left - bounds.width / 2) +
    uy * (startY - bounds.top - bounds.height / 2) + length / 2;
  const scale = length / span;
  const offset = { x: ux * distanceFromCenter / bounds.width, y: uy * distanceFromCenter / bounds.height };
  if (![scale, offset.x, offset.y].every(Number.isFinite)) invalid('linear gradient geometry exceeds export limits');
  return {
    gradientPaint: { coordinates, stops },
    gradient: {
      type: 'solid', style: 'linear', name: a.id, smoothness: 1, align: true,
      angle: -Math.atan2(uy, ux) * 180 / Math.PI, scale, offset,
      colorStops: stops.map(({ position: location, color }) => ({ location, color, midpoint: .5 })),
      opacityStops: stops.map(({ position: location, opacity }) => ({ location, opacity, midpoint: .5 })),
    },
  };
}

function bezierPaths(segments,fillRule){
  const paths=[];let path,point=[0,0];
  const knot=p=>({linked:false,points:[...p,...p,...p]});
  const finish=()=>{if(path?.knots.length>1)paths.push(path);path=null;};
  for(const s of segments){const cmd=s[0].toUpperCase();
    if(cmd==='M'){finish();point=s.slice(1);path={open:false,operation:'combine',fillRule,knots:[knot(point)]};}
    else if(cmd==='Z'){finish();}
    else{
      if(!path)invalid('path starts without move');
      let end,first,second;
      if(cmd==='C'){first=s.slice(1,3);second=s.slice(3,5);end=s.slice(5,7);}
      else if(cmd==='Q'){end=s.slice(3,5);first=[point[0]+2/3*(s[1]-point[0]),point[1]+2/3*(s[2]-point[1])];second=[end[0]+2/3*(s[1]-end[0]),end[1]+2/3*(s[2]-end[1])];}
      else if(cmd==='L')end=s.slice(1);
      else if(cmd==='H')end=[s[1],point[1]];
      else if(cmd==='V')end=[point[0],s[1]];
      else invalid('unsupported path command');
      if(first)path.knots.at(-1).points.splice(4,2,...first);
      const next=knot(end);if(second)next.points.splice(0,2,...second);path.knots.push(next);point=end;
    }
  }finish();return paths;
}
export function vectorSvg(doc){return `<svg xmlns="http://www.w3.org/2000/svg" width="${doc.width}" height="${doc.height}" viewBox="0 0 ${doc.width} ${doc.height}">${doc.shapes.map(s=>`<path fill="rgb(${s.fill.r},${s.fill.g},${s.fill.b})" opacity="${s.opacity}" fill-rule="${s.paths[0]?.fillRule==='even-odd'?'evenodd':'nonzero'}" d="${s.d}"/>`).join('')}</svg>`;}
export function vectorPsdChildren(doc, placement, name){
  return doc.shapes.map((shape,index)=>({name:`${name} · Shape ${index+1}`,opacity:shape.opacity*(shape.paintOpacity??1),vectorFill:shape.gradient ?? {type:'color',color:shape.fill},vectorMask:{paths:shape.paths.map(path=>({...path,knots:path.knots.map(k=>({...k,points:k.points.map((value,i)=>value*placement.scale+(i%2?placement.y:placement.x))}))}))}}));
}
