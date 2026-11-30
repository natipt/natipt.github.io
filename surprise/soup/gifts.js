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

// w is the size along X, left to right.
// h is the size along Y, bottom to top.
// d is the size along Z, front to back.
export function createGift({ w = 0.5, h = 0.5, d = 0.5, paper, ribbonColor = '#d8b15a' }) {
    const gift = new THREE.Group();
    const lidH = h * 0.18, bodyH = h - lidH, rib = Math.min(w, d) * 0.14;

    const paperMat = new THREE.MeshStandardMaterial({ map: paper, roughness: 0.55 });
    const ribbonMat = new THREE.MeshPhysicalMaterial({
        color: ribbonColor, roughness: 0.35, sheen: 1, sheenColor: '#ffffff', // satin
    });

    // Body: the geometry's origin is its center, so lift it by half its height
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, bodyH, d), paperMat);
    body.position.y = bodyH / 2;
    body.add(
        new THREE.Mesh(new THREE.BoxGeometry(w * 1.01, bodyH * 1.01, rib), ribbonMat),
        new THREE.Mesh(new THREE.BoxGeometry(rib, bodyH * 1.01, d * 1.01), ribbonMat)
    );

    // Hinge at the top-back edge of the body
    const hinge = new THREE.Group();
    hinge.position.set(0, bodyH, -d / 2);

    // Lid, offset so its back edge sits on the hinge
    const lid = new THREE.Mesh(new THREE.BoxGeometry(w * 1.05, lidH, d * 1.05), paperMat);
    lid.position.set(0, lidH / 2, d / 2);
    lid.add(
        new THREE.Mesh(new THREE.BoxGeometry(w * 1.06, lidH * 1.02, rib), ribbonMat),
        new THREE.Mesh(new THREE.BoxGeometry(rib, lidH * 1.02, d * 1.06), ribbonMat)
    );

    // Bow: two squashed tori, mirrored
    const loopGeo = new THREE.TorusGeometry(rib * 1.1, rib * 0.28, 8, 24);
    for (const side of [-1, 1]) {
        const loop = new THREE.Mesh(loopGeo, ribbonMat);
        loop.position.set(side * rib * 1.0, lidH / 2 + rib * 0.6, 0);
        loop.rotation.set(0, Math.PI / 2, side * 0.5);
        loop.scale.set(1, 0.6, 1);
        lid.add(loop);
    }
    hinge.add(lid);
    gift.add(body, hinge);

    gift.traverse(o => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } });
    gift.userData = { isGift: true, open: false, openAmount: 0, hinge, hover: 0 };
    return gift;
}
