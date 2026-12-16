import * as THREE from 'three';
import {clayBox} from './gifts.js';
import { toonMaterial, makeRamp, addOutlines } from './toon.js';

// Rounded rectangle centered on 0,0. Works for a Shape (the outline) or a Path (a hole).
export function roundedRect(p, w, h, r) {
    const x = -w / 2, y = -h / 2;
    p.moveTo(x + r, y);
    p.lineTo(x + w - r, y);     p.quadraticCurveTo(x + w, y, x + w, y + r);
    p.lineTo(x + w, y + h - r); p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    p.lineTo(x + r, y + h);     p.quadraticCurveTo(x, y + h, x, y + h - r);
    p.lineTo(x, y + r);         p.quadraticCurveTo(x, y, x + r, y);
    return p;
}

export function buildMixtape(h = 1.5, w = 2.5, d = 0.4, pos) {
    const mixtape = new THREE.Group();
    // mixtape.position.set(3.3, 2.6, 4.9); // TEMP: ~5 units in front of the starting camera, centered on screen

    const mixtapeMat = toonMaterial({color: '#b9a8ec'}); // soft lavender shell
    const mixtapeYellowMat = toonMaterial({color: '#eed82a'});
    const mixtapeBody = new THREE.Mesh(clayBox(w, h, d, 0.12, 0, 0.012), mixtapeMat); // shell: radius 0.12, lumpier clay (0.012)
    
    mixtape.add(mixtapeBody);
    
    // controls.target.copy(mixtape.position); // TEMP: orbit around the cassette while building it
    // controls.update();
    // const axes = new THREE.AxesHelper(2);   // 2 = line length
    // mixtape.add(axes);                      // attach to the cassette: shows ITS local axes
    
    
    const bw = 2.0 - 2 * 0.06; // bottom width of trapezoid (minus the bevel, which grows it back)
    const tw = 1.4 - 2 * 0.06;
    const th = 0.3 - 2 * 0.06;
    const trapezoid = new THREE.Shape();
    trapezoid.moveTo(-bw / 2, 0);    // bottom left
    trapezoid.lineTo( bw / 2, 0);    // bottom right
    trapezoid.lineTo( tw / 2, th);   // top right
    trapezoid.lineTo(-tw / 2, th);   // top left
    const extrudeSettings = {
        depth: 0.17,
        bevelEnabled: true,
        bevelSegments: 8,
        // steps: 2,
        bevelSize: 0.06,      // rounder, clay-like edges
        bevelThickness: 0.06
    };
    const trapezoidGeometry = new THREE.ExtrudeGeometry( trapezoid, extrudeSettings );
    const trapezoidMesh = new THREE.Mesh( trapezoidGeometry, mixtapeMat  );
    trapezoidMesh.position.z = d / 2 - 0.1; 
    trapezoidMesh.position.y = -h / 2 + extrudeSettings.bevelSize; // bevelled bottom lands exactly on the bottom edge
    mixtape.add(trapezoidMesh);
    
      
      // Rim around the 4 edges, flush with the trapezoid
      const boxR = 0.12;  // the body's edge radius (passed to its clayBox above)
      const rimW = 0.26;  // border width: must be at least 2 * rimR
      const rimR = boxR;  // the strips' edge roundness: same as the body
      
      const front = trapezoidMesh.position.z + extrudeSettings.depth + extrudeSettings.bevelThickness; // trapezoid's front surface
      const back  = - d / 2 ;  // the body's side is flat behind d/2 - boxR, so the strip's side joins it seamlessly
      const rimD  = front - back;
      const rimZ  = (front + back) / 2;   // clayBox is centered, so its middle goes halfway between back and front
      
      const strips = [
        { sx: w,    sy: rimW, x: 0,                 y:  h / 2 - rimW / 2 }, // top
        { sx: w,    sy: rimW, x: 0,                 y: -h / 2 + rimW / 2 }, // bottom
        { sx: rimW, sy: h,    x: -w / 2 + rimW / 2, y: 0 },                 // left
        { sx: rimW, sy: h,    x:  w / 2 - rimW / 2, y: 0 },                 // right
      ];
      for (const s of strips) {
        const strip = new THREE.Mesh(clayBox(s.sx, s.sy, rimD, rimR, s.x + s.y, 0.012), mixtapeMat);
        strip.position.set(s.x, s.y, rimZ);
        mixtape.add(strip);
      }
    
    // -- Front label: white / yellow / white stripes, drawn on a canvas --
    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 512; labelCanvas.height = 256;
    const lg = labelCanvas.getContext('2d');
    lg.fillStyle = '#fff'; lg.fillRect(0, 0, 512, 256);             // off-white everywhere
    lg.fillStyle = '#eed82a'; lg.fillRect(0, 256 * 0.25, 512, 256 * 0.5); // yellow stripe across the middle third: startX startY width height
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    
    // warm shadows so the yellow doesn't turn green under the teal ramp
    const labelRamp = makeRamp(['#ffffff', '#ffffff', '#ffffff', '#ffffff'], [0.45, 0.6, 0.84]);
    const labelMat = toonMaterial({ map: labelTex }, labelRamp);
    
    const labelW = w - 2 * rimW + 0.04, labelH = h - 2 * rimW + 0.04; // fills the hollow, edges tucked under the rim
    const label = new THREE.Mesh(new THREE.PlaneGeometry(labelW, labelH), labelMat);
    label.position.z = d / 2 + 0.02; // in front of the body's face (clear of its 0.012 lumps), behind the rim
    mixtape.add(label);
    
    // -- Window: black rectangle in the yellow stripe --
    const winW = w * 0.5, winH = labelH * 0.34; // 3/4 of the yellow stripe's height
    const windowMesh = new THREE.Mesh(clayBox(winW, winH, 0.08, 0.035, 3, 0.008), toonMaterial({ color: '#2e2448' })); // deep plum, rounder
    windowMesh.position.z = d / 2 + 0.01;
    mixtape.add(windowMesh);
    
    // -- Two reels on the window (Groups, so later you can spin them with reel.rotation.z) --
    const reelMat = toonMaterial({ color: '#fff3dd' }, labelRamp);
    const hubMat = toonMaterial({ color: '#ff8fb1' }, labelRamp); // pink accent
    const reels = [];
    for (const side of [-1, 1]) {
      const reel = new THREE.Group();
      const disc = new THREE.Mesh(new THREE.SphereGeometry(winH * 0.35, 24, 16), reelMat); // squashed spheres = soft clay blobs
      disc.scale.z = 0.4;
      const hub = new THREE.Mesh(new THREE.SphereGeometry(winH * 0.14, 16, 12), hubMat);
      hub.scale.z = 0.5;
      hub.position.z = 0.03; // pokes out of the reel's middle
      reel.add(disc, hub);
      reel.position.set(side * winW * 0.27, 0, d / 2 + 0.07);
      mixtape.add(reel);
      reels.push(reel);
    }
    
    // toon outlines on every piece except the flat label (a plane has no 'outward' to push the outline along)
    addOutlines(mixtape, mesh => mesh === label ? null : '#2a1f3d');

    // scene.add(mixtape);
    return mixtape;
}


// ---------------------------------------------------------------------------
// Book: rigid page flips
// ---------------------------------------------------------------------------
// Lies open in its own space: the spine runs along y at x = 0, the pages lie in the x-y plane facing +z
// (so after book.lookAt(camera.position) you look straight down at the pages).
// Each "leaf" is one sheet hinged at the spine, with a drawing on each side. Turning a leaf rotates it
// around the spine (rotation.y 0 -> -PI), like the gift lids' hinge.
// Spread k shows drawing 2k-1 on the left and drawing 2k on the right.

function loadImage(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
    });
}

// A drawing centered on a page-shaped sheet of paper: keeps the drawing's own proportions, adds margins,
// and paints a thin ink border (thin pages can't get the 3D outline). url = null gives a blank page.
async function pageTexture(url, aspect, paper = '#fffaf0') {
    const cv = document.createElement('canvas');
    cv.height = 1024;
    cv.width = Math.round(1024 * aspect);
    const g = cv.getContext('2d');
    g.fillStyle = paper;
    g.fillRect(0, 0, cv.width, cv.height);
    if (url) {
        const img = await loadImage(url);
        // scalle image to 100% of page
        const fit = Math.min(cv.width / img.width, cv.height / img.height);
        const w = img.width * fit, h = img.height * fit;
        g.drawImage(img, (cv.width - w) / 2, (cv.height - h) / 2, w, h);
    }
    g.strokeStyle = '#2a1f3d';
    g.lineWidth = 12;
    g.strokeRect(6, 6, cv.width - 12, cv.height - 12);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4; // stays sharp when the book is tilted
    return tex;
}

const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;

// urls: the drawings in reading order. Returns a Group with userData.next(), .prev(), .update(dt).
// coverImage: optional transparent PNG drawn on the outside of the front cover (the cover color shows through)
export async function buildBook(urls, { W = 1.0, H = 1.3, coverColor = '#ff8fb1', coverImage = null, turnTime = 0.7 } = {}) {
    const book = new THREE.Group();
    const content = new THREE.Group(); // everything goes in here; it slides so the book stays centered (see layoutSpine)
    book.add(content);

    // --- Covers + spine (chunky clay, with outlines) ---
    const coverMat = toonMaterial({ color: coverColor });
    const coverT = 0.06, m = 0.05;             // cover thickness, how far the cover sticks out past the pages
    // back cover: fixed, lying under the right-hand pages
    const backCover = new THREE.Mesh(clayBox(W + m, H + 2 * m, coverT, 0.025, 1, 0.003), coverMat);
    backCover.position.set((W + m) / 2, 0, -coverT / 2 - 0.01); // top surface just under the pages
    content.add(backCover);
    // front cover: on its own hinge at the spine (like a page). rotation.y = 0 -> open, lying on the left;
    // rotation.y = PI -> closed, flipped over on top of the pages (its outside facing up)
    const frontCover = new THREE.Group();
    const frontCoverMesh = new THREE.Mesh(clayBox(W + m, H + 2 * m, coverT, 0.025, -1, 0.003), coverMat);
    frontCoverMesh.position.set(-(W + m) / 2, 0, -coverT / 2 - 0.01);
    frontCover.add(frontCoverMesh);
    content.add(frontCover);
    // spine: a strip along the left edge joining the two covers. Built 1 unit deep, then stretched in z every frame
    // (layoutSpine) to reach from the back cover up to wherever the front cover's hinge edge is.
    const spineW = 0.05;
    const spine = new THREE.Mesh(clayBox(spineW, H + 2 * m, 1, 0.02, 9, 0.003), coverMat);
    spine.position.x = -spineW / 2 + 0.01;   // just outside the covers' left edges (overlapping a hair, no seam)
    content.add(spine);
    addOutlines(book, '#2a1f3d'); // done before the pages are added, so only the covers get outlines

    // --- Cover art: a transparent PNG laid on the front cover's outside face (added after the outlines, so it gets none) ---
    if (coverImage) {
        const img = await loadImage(coverImage);
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        tex.needsUpdate = true;                    // a Texture made from an already-loaded image needs this once
        const cw = W + m, ch = H + 2 * m;          // the cover's size
        const fit = Math.min(cw / img.width, ch / img.height); // as big as fits, keeping the PNG's proportions
        const art = new THREE.Mesh(
            new THREE.PlaneGeometry(img.width * fit, img.height * fit),
            toonMaterial({ map: tex, transparent: true }), // same lighting as the cover, so it looks printed on
        );
        art.rotation.y = Math.PI;                  // face the cover's outside (its -z side), which faces up once it's closed
        art.position.z = -coverT / 2 - 0.006;      // just off that surface (clear of the clay lumps)
        frontCoverMesh.add(art);
    }

    // --- Leaves ---
    const leafCount = Math.ceil(urls.length / 2);
    const textures = await Promise.all(
        Array.from({ length: leafCount * 2 }, (_, i) => pageTexture(urls[i] ?? null, W / H)), // odd count -> last back is blank
    );
    const paperRamp = makeRamp(['#d8d5ea', '#eceaf6', '#f8f7fd', '#ffffff'], [0.45, 0.6, 0.84]); // white paper, pale shading

    const frontGeo = new THREE.PlaneGeometry(W, H);
    frontGeo.translate(W / 2, 0, 0);           // the sheet spans x = 0..W, so it hinges at the spine (x = 0)
    const backGeo = frontGeo.clone();          // seen from behind, a texture is mirrored, so flip the back's u
    const uv = backGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));

    const leaves = [];
    for (let i = 0; i < leafCount; i++) {
        const pivot = new THREE.Group();       // rotate this to turn the page
        pivot.add(
            new THREE.Mesh(frontGeo, toonMaterial({ map: textures[2 * i],     side: THREE.FrontSide }, paperRamp)),
            new THREE.Mesh(backGeo,  toonMaterial({ map: textures[2 * i + 1], side: THREE.BackSide },  paperRamp)),
        );
        content.add(pivot);
        leaves.push(pivot);
    }

    // --- Page turning ---
    const gap = 0.004;   // stacked leaves sit this far apart so they don't flicker (z-fight)
    let turned = 0;      // how many leaves are on the left side
    let closed = true;   // the book starts closed
    let anim = null;     // the leaf (or cover) currently turning: { leaf, from, to, t, z }

    // put every leaf that isn't turning where it belongs; the top of each stack is the leaf nearest the open spread
    function pose() {
        leaves.forEach((leaf, i) => {
            if (anim && leaf === anim.leaf) return;
            const isTurned = i < turned;
            leaf.rotation.y = isTurned ? -Math.PI : 0;
            leaf.position.z = (isTurned ? i + 1 : leafCount - i) * gap;
        });
        if (!(anim && anim.leaf === frontCover)) {
            frontCover.rotation.y = closed ? Math.PI : 0;
            frontCover.position.z = closed ? (leafCount + 1) * gap : 0; // closed: just above the top page
        }
    }
    // stretch the spine from the back cover's bottom to the top of the front cover's hinge edge
    const coverBottom = -coverT - 0.01, coverTop = -0.01; // the covers' faces, in their own (unrotated) space
    function layoutSpine() {
        const c = Math.cos(frontCover.rotation.y), pz = frontCover.position.z;
        const edgeTop = Math.max(coverBottom * c, coverTop * c) + pz;  // where the front cover's hinge edge reaches now
        const top = Math.max(coverTop - 0.005, edgeTop - 0.005);      // a hair below the cover surfaces (no flicker)
        const bottom = coverBottom + 0.005;
        spine.scale.z = top - bottom;
        spine.position.z = (top + bottom) / 2;

        // keep the book centered on its origin: closed -> the cover's middle, open -> the spine
        const open = 1 - frontCover.rotation.y / Math.PI;     // 0 closed .. 1 open
        content.position.x = -(1 - open) * (W + m) / 2;
    }

    pose();
    layoutSpine();

    book.userData = {
        leafCount,
        get spread() { return turned; },
        get closed() { return closed; },
        next() {                                     // open the cover, or turn the right page over to the left
            if (anim) return;
            if (closed) {
                closed = false;
                anim = { leaf: frontCover, from: Math.PI, to: 0, t: 0, z: (leafCount + 2) * gap };
                return;
            }
            if (turned >= leafCount) return;
            anim = { leaf: leaves[turned], from: 0, to: -Math.PI, t: 0, z: (leafCount + 1) * gap };
            turned++;
        },
        prev() {                                     // turn the left page back, or close the cover on the first spread
            if (anim || closed) return;
            if (turned === 0) {
                closed = true;
                anim = { leaf: frontCover, from: 0, to: Math.PI, t: 0, z: (leafCount + 2) * gap };
                return;
            }
            turned--;
            anim = { leaf: leaves[turned], from: -Math.PI, to: 0, t: 0, z: (leafCount + 1) * gap };
        },
        update(dt) {
            if (!anim) return;
            anim.t = Math.min(anim.t + dt / turnTime, 1);
            anim.leaf.rotation.y = anim.from + (anim.to - anim.from) * easeInOut(anim.t); // -PI/2 = standing straight up
            anim.leaf.position.z = anim.z;                                               // above both stacks while turning
            if (anim.t === 1) { anim = null; pose(); }
            layoutSpine();
        },
    };
    return book;
}

// ---------------------------------------------------------------------------
// Game cartridge (Game Boy style)
// ---------------------------------------------------------------------------
// Front faces +z, centered on its origin. Sizes are a real cartridge (57 x 65 x 8 mm) scaled up 20x.
// labelImage: your cover art (PNG/WebP). Until then a placeholder label with the title is drawn.

// the placeholder label: title in the pixel font on a colored sticker
async function placeholderLabel(title, w, h) {
    await document.fonts.load('48px "Press Start 2P"'); // the font comes from Google Fonts: wait for it, or the canvas falls back to a default font
    const cv = document.createElement('canvas');
    cv.width = 1024; cv.height = Math.round(1024 * h / w);
    const g = cv.getContext('2d');
    g.fillStyle = '#ff6b9e'; g.fillRect(0, 0, cv.width, cv.height);           // sticker color
    g.fillStyle = '#2a1f3d'; g.fillRect(40, 40, cv.width - 80, cv.height - 80); // dark "art" window
    g.fillStyle = '#fff6e4';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '88px "Press Start 2P"';
    const words = title.split(' ');
    words.forEach((word, i) => g.fillText(word, cv.width / 2, cv.height / 2 + (i - (words.length - 1) / 2) * 130));
    return cv;
}

export async function buildCartridge({ color = '#c9c7cc', labelImage = null, title = 'MIMSY BLASTR' } = {}) {
    const W = 1.14, H = 1.3, D = 0.16;     // width, height, thickness
    const cut = 0.14;                      // the classic cut-off top-right corner
    const r = 0.06;                        // roundness of the other corners
    const bevel = 0.035;                   // rounded (clay) edges front and back
    const cart = new THREE.Group();
    const plastic = toonMaterial({ color });

    // --- Body: outline with the cut corner, extruded with a round bevel ---
    const x0 = -W / 2 + bevel, x1 = W / 2 - bevel, y0 = -H / 2 + bevel, y1 = H / 2 - bevel; // drawn smaller: the bevel grows it back
    const s = new THREE.Shape();
    s.moveTo(x0 + r, y0);
    s.lineTo(x1 - r, y0);       s.quadraticCurveTo(x1, y0, x1, y0 + r); // bottom-right corner (rounded)
    s.lineTo(x1, y1 - cut);                                            // right side, up to the cut
    s.lineTo(x1 - cut, y1);                                            // the diagonal cut corner
    s.lineTo(x0 + r, y1);       s.quadraticCurveTo(x0, y1, x0, y1 - r); // top-left corner (rounded)
    s.lineTo(x0, y0 + r);       s.quadraticCurveTo(x0, y0, x0 + r, y0); // bottom-left corner (rounded)
    const bodyDepth = D - 2 * bevel;
    const bodyGeo = new THREE.ExtrudeGeometry(s, { depth: bodyDepth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 8 });
    bodyGeo.translate(0, 0, -bodyDepth / 2); // center it: front face at z = D/2, back at -D/2
    cart.add(new THREE.Mesh(bodyGeo, plastic));

    // --- Grip ridges across the top of the front ---
    for (let i = 0; i < 4; i++) {
        const ridge = new THREE.Mesh(clayBox(W * 0.62, 0.028, 0.04, 0.012, i, 0.002), plastic);
        ridge.position.set(-0.05, H / 2 - 0.1 - i * 0.055, D / 2);
        cart.add(ridge);
    }

    // --- Label (your art, or the placeholder) ---
    let labelW = 0.9, labelH = 0.8;
    let source;
    if (labelImage) {
        source = await loadImage(labelImage);
        // labelH = Math.min(labelW * source.height / source.width, 0.86); // follow the art's proportions
        // labelW = labelH * source.width / source.height;
    } else {
        source = await placeholderLabel(title, labelW, labelH);
    }
    const labelTex = new THREE.Texture(source);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    labelTex.anisotropy = 4;
    labelTex.needsUpdate = true;
    const labelRamp = makeRamp(['#d8d5ea', '#eceaf6', '#f8f7fd', '#ffffff'], [0.45, 0.6, 0.84]); // pale shading: the art keeps its colors
    const label = new THREE.Mesh(new THREE.PlaneGeometry(labelW, labelH), toonMaterial({ map: labelTex }, labelRamp));
    label.position.set(0, H / 2 - 0.36 - labelH / 2, D / 2 + 0.003); // under the ridges, just in front of the face
    cart.add(label);

    // --- Little embossed arrow under the label ---
    const a = new THREE.Shape();
    a.moveTo(-0.05, 0); a.lineTo(0.05, 0); a.lineTo(0, -0.06); // pointing down, into the console
    const arrowGeo = new THREE.ExtrudeGeometry(a, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 2 });
    const arrow = new THREE.Mesh(arrowGeo, plastic);
    arrow.position.set(0, label.position.y - labelH / 2 - 0.035, D / 2);
    cart.add(arrow);

    // --- Gold contacts along the bottom of the back ---
    const contacts = new THREE.Mesh(clayBox(W * 0.72, 0.07, 0.02, 0.008, 7, 0.001), toonMaterial({ color: '#e8c15a' }));
    contacts.position.set(0, -H / 2 + 0.08, -D / 2 - 0.004);
    cart.add(contacts);

    addOutlines(cart, mesh => mesh === label ? null : '#2a1f3d'); // ink outline on everything but the flat label

    cart.userData = {
        width: () => H,      // biggest side, for sizing it into an inventory slot
        promptDrop: 0.45,    // how far below its center the "Press A" prompt goes (at the scale it's revealed at)
    };
    return cart;
}
