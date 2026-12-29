import * as THREE from 'https://esm.sh/three@0.170.0';
import { OrbitControls } from 'https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js';
import { Chess } from 'chess.js';

export async function mountChessboard3D(host, options = {}) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#20271f');
  const camera = new THREE.PerspectiveCamera(38, 1, .1, 60);
  camera.position.set(7.8, 9.5, 10.5);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.7));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  host.replaceChildren(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, .15, 0);
  controls.enableDamping = true;
  controls.dampingFactor = .07;
  controls.minDistance = 7;
  controls.maxDistance = 19;
  controls.maxPolarAngle = Math.PI * .48;
  scene.add(new THREE.HemisphereLight(0xfff1dc, 0x493a2b, 1.5));
  scene.add(new THREE.AmbientLight(0xffffff, .32));
  const key = new THREE.DirectionalLight(0xffe5c4, 3.4);
  key.position.set(-6, 12, 8);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xd9e5f2, 1.2);
  fill.position.set(7, 8, -7);
  scene.add(fill);

  const board = new THREE.Group();
  scene.add(board);
  const wood = new THREE.MeshStandardMaterial({ color: '#9b704b', roughness: .55 });
  const light = new THREE.MeshStandardMaterial({ color: '#d6bd91', roughness: .58 });
  const dark = new THREE.MeshStandardMaterial({ color: '#67442f', roughness: .58 });
  const trim = new THREE.MeshStandardMaterial({ color: '#b99860', metalness: .48, roughness: .34 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(8.35, .32, 8.35), wood);
  base.position.y = -.19; base.receiveShadow = true; base.castShadow = true; board.add(base);
  for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
    const sq = new THREE.Mesh(new THREE.BoxGeometry(1,.055,1), (r+c)%2 ? dark : light);
    sq.position.set(c-3.5, .0, r-3.5); sq.receiveShadow = true; board.add(sq);
  }
  const edge = new THREE.Mesh(new THREE.BoxGeometry(8.48,.08,8.48), trim);
  edge.position.y=-.12; board.add(edge);

  const whiteMat = new THREE.MeshStandardMaterial({ color: '#f3ead8', roughness: .28 });
  const blackMat = new THREE.MeshStandardMaterial({ color: '#292a27', roughness: .3 });
  const gold = new THREE.MeshStandardMaterial({ color: '#b99a67', metalness: .55, roughness: .32 });
  const pieces = new THREE.Group(); scene.add(pieces);
  const pieceRoots = [];
  const lathe = (group, profile, mat) => {
    const mesh = new THREE.Mesh(new THREE.LatheGeometry(profile.map(p=>new THREE.Vector2(p[0],p[1])),36),mat);
    mesh.castShadow=true; mesh.receiveShadow=true; group.add(mesh); return mesh;
  };
  function makePiece(type,color) {
    const group = new THREE.Group(), mat = color==='w'?whiteMat:blackMat, accent = color==='w'?gold:trim;
    const band = (y,r) => { const m=new THREE.Mesh(new THREE.TorusGeometry(r,.018,8,32),accent);m.position.y=y;group.add(m); };
    lathe(group,[[0,0],[.22,0],[.28,.04],[.29,.09],[.22,.15],[.17,.2],[.14,.27],[0,.29]],mat);
    band(.12,.25);
    if(type==='p') {
      lathe(group,[[0,.28],[.12,.34],[.11,.48],[.14,.57],[.12,.65],[0,.68]],mat);
      const head=new THREE.Mesh(new THREE.SphereGeometry(.13,24,18),mat);head.position.y=.78;group.add(head);
    } else if(type==='r') {
      lathe(group,[[0,.28],[.16,.34],[.18,.47],[.22,.55],[.22,.66],[0,.68]],mat);
      const crown=new THREE.Mesh(new THREE.CylinderGeometry(.24,.22,.14,8),mat);crown.position.y=.75;group.add(crown);
      for(let i=0;i<8;i++){const a=i*Math.PI/4;const b=new THREE.Mesh(new THREE.BoxGeometry(.11,.15,.12),mat);b.position.set(Math.cos(a)*.18,.87,Math.sin(a)*.18);group.add(b);}
    } else if(type==='n') {
      lathe(group,[[0,.28],[.16,.35],[.17,.48],[.1,.58],[0,.6]],mat);
      const shape=new THREE.Shape();shape.moveTo(-.15,.48);shape.bezierCurveTo(-.22,.7,-.18,.96,-.06,1.04);shape.lineTo(-.12,1.2);shape.lineTo(.02,1.13);shape.bezierCurveTo(.12,1.18,.2,1.08,.2,.98);shape.lineTo(.29,.9);shape.lineTo(.1,.88);shape.bezierCurveTo(.16,.75,.1,.63,.06,.53);shape.closePath();
      const neck=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:.18,bevelEnabled:true,bevelSegments:3,steps:1,bevelSize:.04,bevelThickness:.04}),mat);neck.position.z=-.09;group.add(neck);
      const muzzle=new THREE.Mesh(new THREE.SphereGeometry(.1,18,14),mat);muzzle.position.set(.2,.94,.02);muzzle.scale.set(1.2,.72,.85);group.add(muzzle);
      const eye=new THREE.Mesh(new THREE.SphereGeometry(.022,12,10),gold);eye.position.set(.12,1.04,.105);group.add(eye);
    } else if(type==='b') {
      lathe(group,[[0,.28],[.16,.34],[.18,.48],[.12,.64],[.1,.8],[.07,.91],[0,.94]],mat);
      lathe(group,[[0,.9],[.09,.96],[.11,1.02],[.07,1.13],[0,1.25]],mat);
      band(.95,.1);
    } else {
      lathe(group,[[0,.28],[.17,.34],[.19,.49],[.14,.66],[.17,.78],[0,.84]],mat);
      if(type==='q') {
        for(let i=0;i<9;i++){const a=i*Math.PI*2/9;const bead=new THREE.Mesh(new THREE.SphereGeometry(.05,16,12),gold);bead.position.set(Math.cos(a)*.14,.98,Math.sin(a)*.14);group.add(bead);}
        const orb=new THREE.Mesh(new THREE.SphereGeometry(.09,20,16),gold);orb.position.y=1.05;group.add(orb);
      } else {
        const stem=new THREE.Mesh(new THREE.BoxGeometry(.06,.3,.06),gold);stem.position.y=1.02;group.add(stem);
        const cross=new THREE.Mesh(new THREE.BoxGeometry(.24,.06,.07),gold);cross.position.y=1.08;group.add(cross);
      }
    }
    group.userData={type,color};
    return group;
  }
  function squarePosition(square) {
    const file=square.charCodeAt(0)-97, rank=Number(square[1])-1;
    return new THREE.Vector3(file-3.5,.08,7-rank-3.5);
  }
  let currentFen=options.transitions?.[0]?.fromFen ?? options.fen, flipped=Boolean(options.flipped), interactive=options.interactive!==false, disposed=false;
  function draw(fen) {
    if (disposed) return;
    currentFen=fen;
    // Piece meshes are rebuilt on every position update; release their GPU geometry first.
    pieces.traverse(object => object.geometry?.dispose());
    pieces.clear();pieceRoots.length=0;
    const game=new Chess(fen), rows=game.board();
    for(let r=0;r<8;r++) for(let c=0;c<8;c++) {
      const item=rows[r][c];if(!item)continue;
      const square=String.fromCharCode(97+c)+(8-r);
      const p=makePiece(item.type,item.color);p.position.copy(squarePosition(square));
      if(item.type==='n')p.rotation.y=item.color==='w'?Math.PI:0;
      p.userData.square=square;pieces.add(p);pieceRoots.push(p);
    }
  }
  draw(currentFen);
  async function animateTransitions(transitions, finalFen) {
    if (disposed) return;
    if (!Array.isArray(transitions) || !transitions.length) { draw(finalFen); return; }
    const canInteractAfterAnimation = options.interactive!==false;
    interactive = false;
    const game = new Chess(transitions[0].fromFen);
    const animateRoots = async roots => {
      const duration = 240, starts = roots.map(item => ({ root:item.root, from:item.root.position.clone(), to:item.to }));
      await new Promise(resolve => {
        const start = performance.now();
        const tick = now => {
          if (disposed) { resolve(); return; }
          const t = Math.min(1, (now-start)/duration), eased = 1-Math.pow(1-t,3);
          for (const item of starts) item.root.position.lerpVectors(item.from,item.to,eased);
          if (t < 1) requestAnimationFrame(tick); else resolve();
        };
        requestAnimationFrame(tick);
      });
    };
    for (const entry of transitions) {
      const move = game.move({from:entry.move.from,to:entry.move.to,...(entry.move.promotion?{promotion:entry.move.promotion}:{})});
      if (!move) continue;
      const moving = pieceRoots.find(root=>root.userData.square===move.from);
      const captureSquare = move.flags.includes('e') ? move.to[0] + (Number(move.to[1]) + (move.color==='w'?-1:1)) : move.to;
      const captured = pieceRoots.find(root=>root.userData.square===captureSquare);
      const roots = [];
      if (moving) roots.push({root:moving,to:squarePosition(move.to)});
      if (captured && captured!==moving) { pieces.remove(captured); pieceRoots.splice(pieceRoots.indexOf(captured),1); }
      if (move.flags.includes('k') || move.flags.includes('q')) {
        const rank=move.color==='w'?'1':'8', rookFrom=move.flags.includes('k')?'h'+rank:'a'+rank;
        const rookTo=move.flags.includes('k')?'f'+rank:'d'+rank;
        const rook=pieceRoots.find(root=>root.userData.square===rookFrom);
        if (rook) roots.push({root:rook,to:squarePosition(rookTo)});
      }
      if (roots.length) await animateRoots(roots);
      if (disposed) return;
      draw(game.fen());
    }
    if (!disposed) { draw(finalFen); interactive = canInteractAfterAnimation; }
  }
  if (options.transitions?.length) animateTransitions(options.transitions, options.fen).catch(()=>draw(options.fen));
  const raycaster=new THREE.Raycaster(), pointer=new THREE.Vector2();
  let selected=null, from=null, dragging=false;
  const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-.42);
  function pick(event) {
    const rect=renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height*2-1));
    raycaster.setFromCamera(pointer,camera);
    const hits=raycaster.intersectObjects(pieceRoots,true);
    if(!hits.length)return null;
    let root=hits[0].object;while(root.parent&&root.parent!==pieces)root=root.parent;
    return root.parent===pieces?root:null;
  }
  function pointerDown(event) {
    if(!interactive)return;
    const root=pick(event);if(!root)return;
    const game=new Chess(currentFen);
    if(root.userData.color!==game.turn())return;
    selected=root;from=root.userData.square;dragging=true;controls.enabled=false;
    renderer.domElement.setPointerCapture(event.pointerId);
  }
  function pointerMove(event) {
    if(!dragging||!selected)return;
    const rect=renderer.domElement.getBoundingClientRect();
    pointer.set((event.clientX-rect.left)/rect.width*2-1,-((event.clientY-rect.top)/rect.height*2-1));
    raycaster.setFromCamera(pointer,camera);
    const point=new THREE.Vector3();
    if(raycaster.ray.intersectPlane(plane,point)){selected.position.x=THREE.MathUtils.clamp(point.x,-3.5,3.5);selected.position.z=THREE.MathUtils.clamp(point.z,-3.5,3.5);selected.position.y=.42;}
  }
  function pointerUp() {
    if(!dragging)return;dragging=false;controls.enabled=true;
    if(!selected)return;
    const file=Math.round(selected.position.x+3.5), row=Math.round(selected.position.z+3.5);
    const to=String.fromCharCode(97+file)+(8-row), root=selected;selected=null;
    const game=new Chess(currentFen);
    const legal=game.moves({square:from,verbose:true}).find(move=>move.to===to);
    if(!legal){draw(currentFen);return;}
    const move=game.move({from,to,...(legal.promotion?{promotion:legal.promotion}:{})});
    options.onMove?.(move);
  }
  renderer.domElement.addEventListener('pointerdown',pointerDown);
  renderer.domElement.addEventListener('pointermove',pointerMove);
  renderer.domElement.addEventListener('pointerup',pointerUp);
  renderer.domElement.addEventListener('pointercancel',pointerUp);
  function resize(){const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h,false);}
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  let frame=0,alive=true;
  function animate(){if(!alive)return;frame=requestAnimationFrame(animate);controls.update();renderer.render(scene,camera);}
  animate();
  function setView(){camera.position.set(flipped?-7.8:7.8,9.5,flipped?-10.5:10.5);controls.target.set(0,.15,0);controls.update();}
  setView();
  return {
    update(next={}){if(disposed)return;if(next.fen && next.fen!==currentFen)draw(next.fen);if(typeof next.flipped==='boolean'&&next.flipped!==flipped){flipped=next.flipped;setView();}if(typeof next.interactive==='boolean')interactive=next.interactive;},
    playTransitions(transitions, finalFen){return disposed ? Promise.resolve() : animateTransitions(transitions, finalFen);},
    destroy(){if(disposed)return;disposed=true;alive=false;cancelAnimationFrame(frame);observer.disconnect();controls.dispose();renderer.domElement.removeEventListener('pointerdown',pointerDown);renderer.domElement.removeEventListener('pointermove',pointerMove);renderer.domElement.removeEventListener('pointerup',pointerUp);renderer.domElement.removeEventListener('pointercancel',pointerUp);const geometries=new Set(),materials=new Set();scene.traverse(object=>{if(object.geometry)geometries.add(object.geometry);const list=Array.isArray(object.material)?object.material:[object.material];for(const material of list)if(material)materials.add(material);});for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();renderer.dispose();host.replaceChildren();}
  };
}
