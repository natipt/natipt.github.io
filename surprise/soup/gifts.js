import * as THREE from 'three';

function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }
  
async function stampPaper(url, bg = '#f6efe2', maxAniso = 1) {
    const img = await loadImage(url);
    const size = 512;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const g = cv.getContext('2d');
  
    g.fillStyle = bg;
    g.fillRect(0, 0, size, size);
  
    const cell = size / 3;
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const x = col * cell + cell / 2 + (row % 2) * cell / 2; // brick offset on alternate rows
      const y = row * cell + cell / 2;
      const s = cell * 0.7;                                   // stamp width in canvas pixels
      const rot = ((row * 3 + col) % 5 - 2) * 0.12;            // repeatable small tilts
      for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
        g.save();
        g.translate(x + dx, y + dy);
        g.rotate(rot);
        g.drawImage(img, -s / 2, -s / 2, s, s * img.height / img.width); // keep the aspect ratio
        g.restore();
      }
    }
  
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    return tex;
}

export async function wrappingPaper(pattern, bg, fg, maxAniso = 1) {

    if (pattern === 'mimsy') {
        const mimsyPaper = await stampPaper('mimsy.png', bg, maxAniso);
        return mimsyPaper;
    }

    const size = 256;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size; // powers of two allow mipmaps on every device
    const g = cv.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, size, size);
    g.fillStyle = fg; g.strokeStyle = fg;

    if (pattern === 'stripes') {
    g.lineWidth = 22;
    for (let x = -size; x < size * 2; x += 64) {
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x + size, size); g.stroke();
    }
    } else if (pattern === 'dots') {
    for (let y = 0; y < size; y += 64) for (let x = 0; x < size; x += 64) {
        g.beginPath(); g.arc(x + ((y / 64) % 2) * 32 + 16, y + 32, 10, 0, Math.PI * 2); g.fill();
    }
    } else if (pattern === 'plaid') {
    g.globalAlpha = 0.45;
    for (let i = 0; i < size; i += 64) { g.fillRect(i, 0, 24, size); g.fillRect(0, i, size, 24); }
    }

    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;   // it's a color image: tell three.js to linearize it
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;               // keeps the pattern crisp at grazing angles
    return tex;
}

// -- Build boxes --
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// A rounded box with a gentle lumpy wobble, like it was shaped by hand
function clayBox(w, h, d, radius, seed = 0, lump = 0.006) {
  const geo = new RoundedBoxGeometry(w, h, d, 4, radius); // width, height, depth, segments, radius
  const pos = geo.attributes.position, nrm = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = Math.sin(x * 9 + seed) * Math.sin(y * 7 + seed * 2) * Math.sin(z * 8 + seed * 3);
    pos.setXYZ(i, x + nrm.getX(i) * n * lump, y + nrm.getY(i) * n * lump, z + nrm.getZ(i) * n * lump);
  }
  return geo;
}

function roundedRect(w, d, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);     s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d);     s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r);         s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

// Open-top box: outer size w × d, height h, wall thickness t, corner radius r.
// Occupies y = 0..h with the opening at the top.
function clayTray(w, d, h, t, r) {
  const b = t * 0.3; // bevel: how puffy the edges are (must stay well under half the wall thickness)
  const ext = (shape, depth) => {
    const g = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 4, curveSegments: 10,
    });
    g.rotateX(-Math.PI / 2); // extrude upward (+Y) instead of toward the camera (+Z)
    g.translate(0, b, 0);    // the bevel adds b below the shape, so lift it back to y = 0
    return g;
  };

  // Walls: outer rounded rect with an inner one cut out. The bevel grows the outline by b, so shrink it first.
  const ring = roundedRect(w - 2 * b, d - 2 * b, r);
  ring.holes.push(roundedRect(w - 2 * t + 2 * b, d - 2 * t + 2 * b, Math.max(r - t, 0.005)));
  const walls = ext(ring, h - 2 * b);

  // Floor: a solid slab the thickness of the walls
  const floor = ext(roundedRect(w - 2 * b, d - 2 * b, r), t - 2 * b);

  return mergeGeometries([walls, floor]);
}


// w is the size along X, left to right.
// h is the size along Y, bottom to top.
// d is the size along Z, front to back.
export function createGift({ w = 0.5, h = 0.5, d = 0.5, paper, ribbonColor = '#d8b15a', seed = Math.random() * 10 }) {
    const gift = new THREE.Group();
  
    // --- Sizes ---
    const t = Math.min(w, d) * 0.07;                           // wall thickness
    const gap = t * 0.15;                                      // clearance between lid and body
    const r = Math.min(w, d) * 0.12;                           // corner radius
    const lidW = w + 2 * (t + gap), lidD = d + 2 * (t + gap);  // lid fits around the body
    const lidH = h * 0.28;                                     // skirt + top plate
    const bodyH = h - lidH + t;                                // lid ceiling rests on the body rim
    const rib = Math.min(w, d) * 0.2;                          // ribbon width
    const ribT = rib * 0.35;                                   // how far the ribbon sticks out
  
    // --- Materials ---
    const clay = (opts) => new THREE.MeshPhysicalMaterial({
      roughness: 0.85, metalness: 0, sheen: 0.4, sheenRoughness: 0.8, sheenColor: '#ffffff', ...opts,
    });
    const paperMat = clay({ map: paper });
    const ribbonMat = clay({ color: ribbonColor });
  
    // --- Body: open tray, sitting on y = 0 (no position offset needed) ---
    const body = new THREE.Mesh(clayTray(w, d, bodyH, t, r), paperMat);
    const bodyRibX = new THREE.Mesh(clayBox(w + ribT, bodyH, rib, rib * 0.3, seed + 1), ribbonMat);
    const bodyRibZ = new THREE.Mesh(clayBox(rib, bodyH, d + ribT, rib * 0.3, seed + 2), ribbonMat);
    bodyRibX.position.y = bodyRibZ.position.y = bodyH / 2;     // clayBox is centered, so lift it
    body.add(bodyRibX, bodyRibZ);
  
    // --- Lid: flipped tray, spans y = 0..lidH and z = 0..lidD in its own space ---
    const lidGeo = clayTray(lidW, lidD, lidH, t, r + t);
    lidGeo.rotateX(Math.PI);
    lidGeo.translate(0, lidH, lidD / 2);
    const lid = new THREE.Mesh(lidGeo, paperMat);
  
    const lidRibX = new THREE.Mesh(clayBox(lidW + ribT, lidH + ribT * 0.5, rib, rib * 0.3, seed + 4), ribbonMat);
    const lidRibZ = new THREE.Mesh(clayBox(rib, lidH + ribT * 0.5, lidD + ribT, rib * 0.3, seed + 5), ribbonMat);
    lidRibX.position.set(0, lidH / 2, lidD / 2);               // centered on the lid
    lidRibZ.position.set(0, lidH / 2, lidD / 2);
    lid.add(lidRibX, lidRibZ);
  
    // Bow on top of the lid
    const loopGeo = new THREE.TorusGeometry(rib * 0.9, rib * 0.42, 14, 28);
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(loopGeo, ribbonMat);
      loop.position.set(side * rib * 0.9, lidH + rib * 0.55, lidD / 2);
      loop.rotation.set(0, Math.PI / 2, side * 0.45);
      loop.scale.set(1, 0.75, 1.1);
      lid.add(loop);
    }
    const knot = new THREE.Mesh(new THREE.SphereGeometry(rib * 0.45, 20, 14), ribbonMat);
    knot.position.set(0, lidH + rib * 0.3, lidD / 2);
    knot.scale.set(1, 0.8, 1);
    lid.add(knot);
  
    // --- Hinge at the lid's bottom-back edge ---
    const hinge = new THREE.Group();
    hinge.position.set(0, bodyH - (lidH - t), -lidD / 2);
    hinge.add(lid);
  
    gift.add(body, hinge);
    gift.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    gift.userData = {
      isGift: true, open: false, openAmount: 0, hover: 0,
      hinge, hingeY: hinge.position.y, paperMat, baseY: 0,
    };
    return gift;
}