import * as THREE from 'three';
import {clayBox} from './gifts.js';
import { toonMaterial, makeRamp, addOutlines } from './toon.js';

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
    
    // Rounded rectangle centered on 0,0. Works for a Shape (the outline) or a Path (a hole).
    function roundedRect(p, w, h, r) {
        const x = -w / 2, y = -h / 2;
        p.moveTo(x + r, y);
        p.lineTo(x + w - r, y);     p.quadraticCurveTo(x + w, y, x + w, y + r);
        p.lineTo(x + w, y + h - r); p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        p.lineTo(x + r, y + h);     p.quadraticCurveTo(x, y + h, x, y + h - r);
        p.lineTo(x, y + r);         p.quadraticCurveTo(x, y, x + r, y);
        return p;
      }
      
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

