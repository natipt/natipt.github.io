import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMaterial, makeRamp, addOutlines, setOutlineResolution, setOutlineStyle, ownOutline } from './toon.js';
import { createSky, SKY } from './sky.js';

// phones and tablets: finger, no keyboard -> prompts say "Tap" instead of "Press A"
const isTouch = matchMedia('(pointer: coarse)').matches;

// -- Renderer --
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
setOutlineResolution(renderer, 3); // outline width in CSS pixels

// -- Scene & Cam --
const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY.horizon); // fallback; the sky sphere covers it
const sky = createSky();
scene.add(sky);
scene.fog = new THREE.Fog(SKY.horizon, 49, 50); // far ground fades into the horizon glow

const camera = new THREE.PerspectiveCamera(
    45, // vertical
    window.innerWidth / window.innerHeight, // aspect
    0.1, // near plane
    200 // far plane
);
// camera.position.set(6, 3.5, 9);
// scene.add(camera);

// const controls = new OrbitControls(camera, renderer.domElement);
// controls.target.set(0, 1.6, 0); // center of the orbiting -- TODO: set to middle of tree

camera.position.set(0, 6, 0);
scene.add(camera);
const controls = new OrbitControls(camera, renderer.domElement);
controls.maxPolarAngle = Math.PI; // allow looking up during the intro; the intro pan puts back the "never dip below ground" limit
controls.enabled = false;         // no orbiting until the intro is done
controls.target.set(-0.65, 16, -2);

import { drawTitle } from './title.js';
const title = drawTitle(); // { prompt, duration }: used by the intro section at the bottom

controls.enableDamping = true;
controls.minDistance = 4;
controls.maxDistance = 25;
controls.update();

window.camera = camera;     // TEMP: for console tweaking
window.controls = controls;

// -- Loop --
const timer = new THREE.Timer();
timer.connect(document);
const updaters = [];
updaters.push((dt, t) => sky.update(camera, t)); // keep the sky centered on the camera, twinkle stars

renderer.setAnimationLoop((timestamp) => {
    timer.update(timestamp);
    // i get delta from last frame and always use dt so that 
    // physics doesnt slow down at different frequencies
    // the 1/90 is a clamp so physics doesnt explode
    const dt = Math.min(timer.getDelta(), 1 / 90); 
    const t = timer.getElapsed();
    for (const fn of updaters) fn(dt, t);
    controls.update();
    renderer.render(scene, camera);
});

// -- Resize handler --
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight; 
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    setOutlineResolution(renderer); // outlines stay the same pixel width
})

// -- the ground --
const { smoothstep } = THREE.MathUtils;
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';

// Seeded random numbers (mulberry32): the same seed always gives the same sequence
function mulberry32(seed) {
    return function () {
        seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// Noise seed: soup.html?seed=123 uses that seed, otherwise a random one. 
const urlSeed = new URLSearchParams(location.search).get('seed');
const SEED = urlSeed !== null ? Number(urlSeed) : Math.floor(Math.random() * 2 ** 32);
console.log('noise seed:', SEED);
// nice seeds so far: 2972432111, 1647436315, 3958821438 !!, 2388865340, 306242874 !!, 3677717142, 3682314582 !!
// 443706207 is nice for the opening gift angle

const simplex = new SimplexNoise({ random: mulberry32(SEED) });

function groundHeight(x,z) {
    const r = Math.hypot(x, z);

    // simplex.noise(x * frequency, z * frequency) * amplitude;
    let h = (simplex.noise(x * 0.2, z * 0.2) * 0.25 
        + simplex.noise(x * 0.05, z * 0.05) * 1.0) * smoothstep(r, 3, 5); 
    // let h = smoothstep(r, 0.5, 6.0);
    return h;
}

const snowMaterial = toonMaterial({
    vertexColors: true,
    color: '#ffffff',
});

// Ground snow: each vertex stores how high it is (0..1, in its color), and the shader snaps that to
// a few flat bands per pixel, so band edges follow the hills smoothly instead of zig-zagging along triangles.
const GROUND = { low: '#0f75a8', high: '#ffffff', bands: 4 }; 
const groundMaterial = toonMaterial({ vertexColors: true, color: '#ffffff' });
{
    const toonCompile = groundMaterial.onBeforeCompile;
    const uniforms = {
        uLow: { value: new THREE.Color(GROUND.low) },
        uHigh: { value: new THREE.Color(GROUND.high) },
        uBands: { value: GROUND.bands },
    };
    groundMaterial.onBeforeCompile = (shader, renderer) => {
        toonCompile(shader, renderer); // keep the toon ramp
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform vec3 uLow, uHigh;\nuniform float uBands;')
            .replace('#include <color_fragment>', /* glsl */`
                float x = vColor.r * uBands;              // which band we're in, with a fractional part
                float aa = fwidth( x );                   // about one pixel, to soften the band edge
                float band = floor( x ) + smoothstep( 1.0 - aa, 1.0, fract( x ) );
                diffuseColor.rgb *= mix( uLow, uHigh, clamp( band / ( uBands - 1.0 ), 0.0, 1.0 ) );
            `);
    };
    groundMaterial.customProgramCacheKey = () => 'soupGroundBands';
}

function CreateGround() {
    const size = 60, segments = 180;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);

    geo.rotateX(-Math.PI / 2);

    // deform ground to be moundy and also add white on the highs and blue on the lows
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i ++) {
        pos.setY(i, groundHeight(pos.getX(i), pos.getZ(i)));
        // how high this spot is, 0 (valleys) .. 1 (hilltops); groundMaterial turns it into stepped colors
        const t = smoothstep(pos.getY(i), -1.0, 0.7);
        colors[i * 3] = colors[i * 3 + 1] = colors[i * 3 + 2] = t;
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // TODO: ADD GLITTER !!
    // TODO: maybe even add sled tracks??
    const ground = new THREE.Mesh(geo, groundMaterial);
    ground.receiveShadow = true;
    ground.name = 'ground';
    addOutlines(ground, '#2b3a65');
    return ground;
}

scene.add(CreateGround());

// -- Easter egg the fires of hell --
const hell = new THREE.Group();
hell.position.y = -3;                          // lowest valley is approx -1.25
scene.add(hell);

const lava = new THREE.Mesh(
  new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: '#c2261b' })   // Basic: unlit, so it glows the same in the dark
);
hell.add(lava);

// an emoji drawn on a canvas, as a sprite (always faces the camera, so no modeling needed)
function emojiSprite(ch, size) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.font = '100px serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, 64, 70);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: false, alphaTest:0.5 }));
  s.scale.setScalar(size);
  return s;
}

const flames = [];
for (let i = 0; i < 100; i++) {
  const s = emojiSprite(Math.random() < 0.75 ? '🔥' : '💀', 0.6 + Math.random() * 0.8);
  s.position.set((Math.random() - 0.5) * 40, s.scale.y / 2, (Math.random() - 0.5) * 40);
  s.userData.phase = Math.random() * 10;
  hell.add(s);
  flames.push(s);
}

// flicker: wobble each one's height a little
updaters.push((dt, t) => {
  for (const s of flames) s.scale.y = s.scale.x * (1 + 0.15 * Math.sin(t * 8 + s.userData.phase));
});

// night lighting: a soft purple/navy fill (kept low so the toon bands stay crisp) and pale moonlight
const tempFill = new THREE.HemisphereLight('#a99cff', '#4a4890', 1.6); // lavender fill, so shaded sides stay colorful
const tempSun = new THREE.DirectionalLight('#fff6e8', 3.4);            // warm white moonlight; lit side shows the true colors
tempSun.castShadow = true;
tempSun.shadow.intensity = 0.4;
tempSun.shadow.mapSize.set(2048, 2048); // crisper shadow edges, more "drawn"
tempSun.position.set(5, 10, 4);
scene.add(tempFill, tempSun);

// -- Tree -- 
const groundY = groundHeight(0, 0); 

const TREE = {
    trunkHeight: 0.9,
    trunkSink: 0.05,     // how far the trunk sinks into the snow, so there's never a gap
    trunkVisible: 0.75,  // ground -> bottom of the lowest tier

    // tier shape (shared by all tiers)
    concavity: 1.2,      // 1 = straight sides, >1 = sides curve inward
    thickness: 0.12,     // how thick the clay "skirt" is; also sets how round the rim is
    profileSteps: 24,    // points along each side of the profile
    capSteps: 10,        // points around the rounded rim
    latheSegments: 128,  // slices around the trunk (lobes need ~8+ each to stay smooth)

    // scallops (shared by all tiers)
    lobesPerUnit: 9,     // lobes per unit of radius, so lobes are the same size on every tier
    lobeDepth: 0.5,     // horizontal: how far the pinches between lobes go in toward the trunk
    lobeRoundness: 0.6,  // lobe shape: 1 = gentle wave, lower = fatter puffs with sharper pinches
    lobeReach: 0.7,     // vertical: fraction of the tier's height where the lobes fade out

    // each tier: bottom is measured from the bottom of the lowest tier
    tiers: [
        { bottom: 0.00, height: 1.7, radius: 1.30 },
        { bottom: 0.88, height: 1.38, radius: 1.025 },
        { bottom: 1.7, height: 0.97, radius: 0.7 },
    ],

    // snowcap settings
    snowCover: 0.65, // how far down the top of each tier the snow reaches
    snowThickness: 0.08, // how thick the clay snow layer is; also the diameter of its rounded edge
    snowRows: 24, // grid rows tip to edge
    snowBeadSteps: 10,    // rows around the rounded edge (half circle)
    snowUnderRows: 4,     // rows on the hidden underside
    snowUnderLength: 0.1, // how far the underside runs back up inside the tier (in f units)
    dripLength: 0.5,
    dripSharpness: 3, 
    dripFrequency: 1.5,
    snowLip: 0.25, // fraction of the top surface (near the edge) where the snow blends from its smooth wave to following the lobes exactly
    snowTuck: 0.01, // how far snocap sinks into tier
};
TREE.foliageBottom = groundY + TREE.trunkVisible;
TREE.top = TREE.foliageBottom + Math.max(...TREE.tiers.map(t => t.bottom + t.height)); // tip of the tree

// trunk
const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.4, TREE.trunkHeight, 14), // radius top, radius bot, height, radial segments
    toonMaterial({ color: '#4a2f1d' })
);
trunk.position.y = groundY - TREE.trunkSink + TREE.trunkHeight / 2; // CylinderGeometry is centered
trunk.castShadow = true;
scene.add(trunk);
addOutlines(trunk, '#2a160c');

const foliageMaterial = toonMaterial({ color: '#26a377' }); 

// 2D outline of one tier (x = distance from trunk, y = height), spun around the trunk by LatheGeometry.
// It's a closed loop around a thick "skirt": top surface (tip -> rim), rounded rim, underside (rim -> tip).
function tierProfile({ height, radius }) {
    const { concavity: p, thickness: T, profileSteps, capSteps } = TREE;
    const half = T / 2;
    const tipY = height - half, endX = radius - half, endY = half;

    // midline of the skirt, s = 0 at the tip, 1 at the rim.
    // concave because x grows like s^p while y falls in a straight line
    const mid = s => new THREE.Vector2(endX * s ** p, THREE.MathUtils.lerp(tipY, endY, s));
    // unit normal of the midline, pointing up/out of the top surface
    const normal = s => {
        const dx = endX * p * Math.max(s, 1e-4) ** (p - 1); // derivative of x (guard: 0^negative)
        const dy = endY - tipY;                             // derivative of y (negative: going down)
        return new THREE.Vector2(-dy, dx).normalize();
    };

    const pts = [new THREE.Vector2(0, height)];             // top tip, on the trunk axis
    for (let i = 1; i <= profileSteps; i++) {               // top surface: midline pushed out by half the thickness
        const s = i / profileSteps;
        pts.push(mid(s).addScaledVector(normal(s), half));
    }
    const top = pts.slice(); // save a copy for the snow cap later

    const end = mid(1), n1 = normal(1), a0 = Math.atan2(n1.y, n1.x);
    for (let i = 1; i < capSteps; i++) {                     // rounded rim: half circle around the midline's end
        const a = a0 - Math.PI * i / capSteps;
        pts.push(new THREE.Vector2(end.x + Math.cos(a) * half, end.y + Math.sin(a) * half));
    }
    for (let i = profileSteps; i >= 1; i--) {               // underside: midline pushed in by half the thickness
        const s = i / profileSteps;
        const q = mid(s).addScaledVector(normal(s), -half);
        if (q.x > 0) pts.push(q);                           // near the tip it would cross the axis; skip those
    }
    pts.push(new THREE.Vector2(0, pts[pts.length - 1].y)); // close the underside on the axis

    // LatheGeometry makes faces point outward when the outline runs this way around
    return {outline: pts.reverse(), top: top};
}

// Scallop shape for one tier. Does the per-tier setup once and returns a function
// inset(y, theta) -> how far to pull a point at height y (tier-local) and angle theta in toward the trunk.
// Lobe tips get 0 (they stay at the tier's radius); the effect fades out going up the tier.
// Shared by the foliage, the snow, and later ornaments, so they all agree on where the lobes are.
function makeScallop({ height, radius }, seed) {
    const { lobesPerUnit, lobeDepth, lobeRoundness, lobeReach, thickness } = TREE;
    const n = Math.max(1, Math.round(radius * lobesPerUnit)); // whole number, so the pattern wraps with no seam
    const rimY = thickness / 2;                  // height of the middle of the rounded rim
    const fadeTop = rimY + lobeReach * height;   // lobes are gone by here

    const inset = (y, theta) => {
        const lobe = Math.abs(Math.sin(n * (theta + seed) / 2)) ** lobeRoundness; // 1 at a lobe's center, 0 at a pinch
        const weight = 1 - smoothstep(y, rimY, fadeTop);                          // 1 at/below the rim, 0 above fadeTop
        return lobeDepth * weight * (1 - lobe);
    };
    inset.lobes = n; // share the lobe count so the snow's wave can stay in sync
    return inset;
}

// Top surface of one tier (unscalloped), from tierProfile's `top` points.
// Returns surfaceAt(f): f = 0 at the tip, 1 at the rim -> { point, normal } as 2D vectors
// (x = distance from the trunk, y = height, tier-local). normal points up/out, length 1.
function makeSurface(top) {
    const last = top.length - 1;

    return (f) => {
        const idx = f * last;
        const i0 = Math.min(Math.floor(idx), last - 1); // so top[i0 + 1] always exists, even at f = 1
        const t = idx - i0;                             // 0..1 between top[i0] and top[i0 + 1]

        const point = new THREE.Vector2().lerpVectors(top[i0], top[i0 + 1], t);

        // on the trunk axis (the tip): straight up, so the snow closes into a point instead of a ring
        if (point.x < 1e-6) return { point, normal: new THREE.Vector2(0, 1) };

        const tangent = top[i0 + 1].clone().sub(top[i0]);                  // direction the outline runs here
        const normal = new THREE.Vector2(-tangent.y, tangent.x).normalize(); // tangent turned 90° counterclockwise
        if (normal.y < 0) normal.negate();                                  // safety net: always point up/out
        return { point, normal };
    };
}

function createSnowCap(surfaceAt, inset, seed) {
    const { snowRows, snowBeadSteps, snowUnderRows, snowUnderLength, latheSegments, snowCover, snowThickness,
            dripLength, dripFrequency, dripSharpness, snowLip, snowTuck } = TREE;

    // Cross-section of the snow, a closed outline like the tier's skirt:
    //   top:   tip -> drip edge, snowThickness above the tier
    //   bead:  half circle at the edge that rolls over and under (fat rounded edge)
    //   under: back up the slope a little, snowTuck *inside* the tier, so it's hidden
    // Each row of the grid is one point of that outline; rows[k] says which part and where.
    const rows = [];
    for (let j = 0; j <= snowRows; j++)      rows.push({ part: 'top',   u: j / snowRows });            // u: 0 tip -> 1 edge
    for (let j = 1; j <= snowBeadSteps; j++) rows.push({ part: 'bead',  a: Math.PI * j / snowBeadSteps }); // a: 0 -> 180° around the bead
    for (let j = 1; j <= snowUnderRows; j++) rows.push({ part: 'under', back: j / snowUnderRows });     // back: 0 -> 1 up the underside
    const N = rows.length - 1;

    // Dummy grid: a cylinder of radius 1, used only for its rows/columns of vertices and triangles.
    // Row k sits at y = -k/N. Points go from y = -1 UP to y = 0 so the lathe's faces point outward.
    const gridPoints = [];
    for (let k = N; k >= 0; k--) {
        gridPoints.push(new THREE.Vector2(1, -k / N));
    }
    const geo = new THREE.LatheGeometry(gridPoints, latheSegments);

    const g = x => x - x * x / 2;                        // rounds off the pinches for the smooth snow inset
    const beadCenter = (snowThickness - snowTuck) / 2;   // bead circle's center, as an offset from the tier surface
    const beadRadius = (snowThickness + snowTuck) / 2;   // from +snowThickness (top) round to -snowTuck (under)

    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const row = rows[Math.round(-pos.getY(i) * N)];
        const theta = Math.atan2(pos.getZ(i), pos.getX(i));

        // drip edge for this column: noise sampled on a circle (no seam), remapped to 0..1 and sharpened
        let d = simplex.noise(Math.cos(theta) * dripFrequency, Math.sin(theta) * dripFrequency + seed * 10);
        d = (d * 0.5 + 0.5) ** dripSharpness;
        const edge = Math.min(snowCover + dripLength * d, 1.1);

        // f: where along the tier surface. off: distance out along the normal. along: distance down the slope (bead only).
        // k: how much to follow the foliage's real lobes (0 = smooth snow inset, 1 = exactly the foliage inset)
        let f, off, along = 0, k;
        if (row.part === 'top') {
            f = row.u * edge;
            off = snowThickness;
            k = THREE.MathUtils.clamp((row.u - (1 - snowLip)) / snowLip, 0, 1);
        } else if (row.part === 'bead') {
            f = edge;
            off = beadCenter + beadRadius * Math.cos(row.a);
            along = beadRadius * Math.sin(row.a);
            k = 1;
        } else {
            f = Math.max(0, edge - snowUnderLength * row.back);
            off = -snowTuck;
            k = 1;
        }

        const { point, normal } = surfaceAt(f);
        // down-slope direction is the normal turned 90° clockwise: (normal.y, -normal.x)
        const h = point.y + normal.y * off - normal.x * along;

        const maxHere = inset(h, -seed);
        const snowInset = maxHere > 1e-6 ? 0.6 * maxHere * g(inset(h, theta) / maxHere) : 0;
        const usedInset = THREE.MathUtils.lerp(snowInset, inset(h, theta), k);
        const r = Math.max(0, point.x + normal.x * off + normal.y * along - usedInset);
        pos.setXYZ(i, r * Math.cos(theta), h, r * Math.sin(theta));
    }

    geo.computeVertexNormals();

    // vertex colors: all white for now (snowMaterial multiplies its color by these)
    const colors = new Float32Array(pos.count * 3).fill(1); // r, g, b per vertex
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const snow = new THREE.Mesh(geo, snowMaterial);
    snow.castShadow = true;
    snow.receiveShadow = false; // keep the snow clean; it still gets toon shading and still casts shadows
    return snow;
}

// Pinch the tier's rim into lobes using inset(y, theta) from makeScallop.
// Returns a new geometry (mergeVertices makes a copy).
function scallopTier(geo, inset) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const r = Math.hypot(x, z);
        if (r < 1e-6) continue; // on the trunk axis (tips): nothing to push

        const newR = Math.max(0, r - inset(y, Math.atan2(z, x)));
        pos.setXYZ(i, x * newR / r, y, z * newR / r); // move straight toward the trunk
    }

    // the lathe duplicates vertices along its seam; merge them so normals are smooth across it
    geo.deleteAttribute('uv');
    geo.deleteAttribute('normal');
    const merged = mergeVertices(geo);
    merged.computeVertexNormals();
    return merged;
}

function createFoliageTier(tier, seed) {
    const { bottom } = tier;
    const { outline, top } = tierProfile(tier);
    const lathe = new THREE.LatheGeometry(outline, TREE.latheSegments); // base already at y = 0
    const inset = makeScallop(tier, seed);
    const geo = scallopTier(lathe, inset);

    const mesh = new THREE.Mesh(geo, foliageMaterial);
    mesh.position.y = TREE.foliageBottom + bottom;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.seed = seed;   // for per-tier variation (snow drips)
    mesh.userData.inset = inset; // the tier's scallop shape, for snow and ornaments

    mesh.userData.surfaceAt = makeSurface(top);

    mesh.add(createSnowCap(mesh.userData.surfaceAt, inset, seed));

    // DEBUG
    // const geometry = new THREE.SphereGeometry(0.03, 16, 16);
    // const material = new THREE.MeshBasicMaterial({ color: 0xffff00 });
    // for (let f = 0; f < 1.1; f += 0.25) {
    //     let { point, normal } = mesh.userData.surfaceAt(f);
    //     const sphere = new THREE.Mesh(geometry, material);
    //     sphere.position.set(point.x - mesh.userData.inset(point.y, 0), point.y, 0);
    //     mesh.add(sphere);

    //     const direction = new THREE.Vector3(normal.x, normal.y, 0);
    //     const origin = sphere.position;
    //     const arrow = new THREE.ArrowHelper(direction, origin, 0.2, 0xff00ff);
    //     mesh.add(arrow);   
    // }

    return mesh;
}

const foliage = new THREE.Group();
foliage.name = 'foliage';
TREE.tiers.forEach((tier, i) => foliage.add(createFoliageTier(tier, i * 1.7)));
scene.add(foliage);
addOutlines(foliage, mesh => mesh.material === snowMaterial ? '#27306b' : '#0e3b33'); // snow: dark blue, tiers: deep teal


// -- Gifts --
import { createGift, wrappingPaper } from './gifts.js';

const maxAniso = renderer.capabilities.getMaxAnisotropy();

const giftSpecs = [
    { w: 0.55, h: 0.55, d: 0.55, pattern: 'mimsy', bg: '#e8394f', fg: '#f3e9d2', item: 'mimsy blastr' }, 
    { w: 0.38, h: 0.55, d: 0.38, pattern: 'dots',    bg: '#3fb38a', fg: '#f6d37a', item: 'favorite recipes' },
    { w: 0.80, h: 0.25, d: 0.45, pattern: 'plaid',   bg: '#4f7fe0', fg: '#e8eefc', item: 'the book of mimmy' }, // WILL CONTAIN THE BOOK
    { w: 0.45, h: 0.35, d: 0.45, pattern: 'dots',    bg: '#fff6e6', fg: '#b3122e', item: 'souplight' }, 
    { w: 0.30, h: 0.30, d: 0.30, pattern: 'stripes', bg: '#ffc94a', fg: '#7a1f4d', item: 'rick' }, // plays rick.mp4 big, then it becomes a little video screen you can keep
    { w: 0.60, h: 0.30, d: 0.40, pattern: 'plaid',   bg: '#d95599', fg: '#ffd9e6', item: 'mixtape' }, // WILL CONTAIN THE MIXTAPE
];

const GIFT_DIALOG = { 
    'mimsy blastr': [
        { who: 'nati', img: 'pixel-nati-serious.png', text: 'Um... your wishlist said you wanted toys for Mimsy...' },
        { who: 'nati', img: 'pixel-nati.png', text: 'So I ostensibly tried to make her a little kitty videogame?' },
        { who: 'nati', img: 'pixel-nati-serious.png', text: 'It may or may not be playable by a cat by sort of walking on the computer keyboard.' },
        { who: 'nati', img: 'pixel-nati-serious.png', text: 'And it may or may not be vaguely amusing for a human.' }
    ], 
    'souplight': [
        { who: 'nati', img: 'pixel-nati.png', text: 'A 4nd anniversary reprinting of the seminal 2022 classic by Leah... AUTOGRAPHED BY THE AUTHOR HERSELF!!!' }
    ],
    'rick': [
        { who: 'nati', img: 'pixel-nati.png', text: "We're no strangers to love... you know the rules... ‧₊˚♪ 𝄞₊˚⊹ ♫ ‧₊˚♬ ⊹˚₊ doo doo..."},
        { who: 'nati', img: 'pixel-nati-serious.png', text: "Is Rickrolling still a thing? I guess this settles the question of whether I am Gen Z or Millenial."}
    ]
}

const gifts = [];

for (const [i, spec] of giftSpecs.entries()) {
    const paper = await wrappingPaper(spec.pattern, spec.bg, spec.fg, maxAniso); // wait for the texture
    const gift = createGift({
        ...spec,
        paper: paper,
      });
    const a = (i / giftSpecs.length) * Math.PI * 2 + 0.4;
    const r = THREE.MathUtils.randFloat(1.05, 1.6);
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    gift.position.set(x, groundHeight(x, z), z); // sink slightly into the snow
    gift.rotation.y = Math.random() * Math.PI;
    scene.add(gift);
    addOutlines(gift, new THREE.Color(spec.bg).multiplyScalar(0.1)); // darken the paper color for the outline
    gift.userData.item = spec.item;
    gift.userData.w = spec.w;   // its width, so an opened gift knows how far to set its lid aside
    // addOutlines(gift, '#0e313b');
    gifts.push(gift);
};

// shared bottom container (see .bottom-hud in soup.html): buttons above, inventory below
const bottomHud = document.createElement('div');
bottomHud.className = 'bottom-hud';
document.body.appendChild(bottomHud);

const inventoryBar = document.createElement('div');
inventoryBar.className = 'inventory';
const slots = gifts.map((gift, i) => {
    gift.userData.index = i;
    const slot = document.createElement('div');
    slot.className = 'slot';
    inventoryBar.appendChild(slot);
    return slot;
});
bottomHud.appendChild(inventoryBar);
inventoryBar.hidden = true;


// -- Gift cliking logic---
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2(); // normalized device coordinates: x, y in [-1, 1], y up
let hovered = null;

function pickGift(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x =  ((event.clientX - rect.left) / rect.width)  * 2 - 1;
  pointer.y = -((event.clientY - rect.top)  / rect.height) * 2 + 1; // DOM y points down; NDC y up
  raycaster.setFromCamera(pointer, camera);

  const hits = raycaster.intersectObjects(gifts, true); // true = test descendants too
  if (!hits.length) return null;
  let o = hits[0].object; // hits are sorted nearest first
  while (o && !o.userData.isGift) o = o.parent; // climb from ribbon/lid/bow up to the gift Group
  if (o?.userData.open) return null;            // opened gifts are just decoration now: no hover, no click
  return o;
}

const SHAKE = {duration: 0.5, height: 0.25, wiggles: 4, tilt: 0.12}
function shakeGift(gift) {
    const u = gift.userData;
    if (u.shakeTime > 0) return; // already shaking
    u.shakeTime = SHAKE.duration;
    u.restY ??= gift.position.y; 
}

updaters.push((dt) => {
    for (const gift of gifts) {
        const u = gift.userData;
        if (!(u.shakeTime > 0)) continue;
        
        u.shakeTime = Math.max(u.shakeTime - dt, 0);
        const p = 1 - u.shakeTime / SHAKE.duration; // progress 0-> 1

        const arc = Math.sin(Math.PI * p);
        const wiggle = Math.sin(p * Math.PI * 2 * SHAKE.wiggles);

        gift.position.y = u.restY + arc * SHAKE.height;
        gift.rotation.z = wiggle * arc * SHAKE.tilt * 0.3;
        gift.rotation.x = wiggle* arc * SHAKE.tilt;
    };
});

// -- Gift focus: click a gift -> camera swings over, gift flies up to the screen spinning --
const FOCUS = {
  camera: new THREE.Vector3(13.26, 2.66, 5.85), // where the camera goes (3 units further back than the view you picked, so the tree looks smaller)
  target: new THREE.Vector3(-5.25, 1.6, 4.58),   // where it looks (turned slightly left, so the tree sits a touch further right)
  duration: 1.2,  // seconds for the swing in (and back out)
  distance: 2.2,  // how far in front of the camera the gift floats (smaller = bigger on screen)
  screenX: 0,     // where the gift floats across the screen: -1 = left edge, 0 = center, 1 = right edge (phones always center)
  turns: 2,       // full spins during the flight
  idleSpin: 0.6,  // radians per second while it floats
};

let focus = null; // the gift being looked at, plus everything needed to put it back
let using = null; // the inventory item in use (book being read, cart in the Game Boy). Declared up here, before any
                  // top-level await, so key listeners that fire while assets are still loading can read it
const lerp = THREE.MathUtils.lerp;
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2; // easeInOutCubic: slow, fast, slow

const _s0 = new THREE.Spherical(), _s1 = new THREE.Spherical(), _v = new THREE.Vector3();

// Move the camera between two views, swinging around the target instead of cutting straight across.
function swingCamera(fromCam, fromTarget, toCam, toTarget, e) {
  controls.target.lerpVectors(fromTarget, toTarget, e);
  _s0.setFromVector3(_v.subVectors(fromCam, fromTarget)); // start: distance + angles around the target
  _s1.setFromVector3(_v.subVectors(toCam, toTarget));     // end
  let dTheta = _s1.theta - _s0.theta;
  dTheta = Math.atan2(Math.sin(dTheta), Math.cos(dTheta)); // go the short way around
  _s0.set(lerp(_s0.radius, _s1.radius, e), lerp(_s0.phi, _s1.phi, e), _s0.theta + dTheta * e);
  camera.position.copy(controls.target).add(_v.setFromSpherical(_s0));
  camera.lookAt(controls.target);
  camera.updateMatrixWorld(); // so holdPoint below uses this frame's camera, not last frame's
}

// Screen position (ndcX, ndcY in -1..1) at `depth` in front of the camera -> a point in CAMERA space
function screenToCamera(ndcX, ndcY, depth, out) {
    const halfH = depth * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // half the visible height at that depth
    return out.set(ndcX * halfH * camera.aspect, ndcY * halfH, -depth);
  }
// The world-space point where the gift should float: `distance` in front of the camera, shifted left on desktop.
function holdPoint(out) {
    const x = camera.aspect < 1 ? 0 : FOCUS.screenX;
    return camera.localToWorld(screenToCamera(x, 0, FOCUS.distance, out));
  }
  
// an inventory slot: the slot's center on screen, in camera space (for camera children)
function slotPoint(slot, out) {
    const r = slot.getBoundingClientRect();
    const ndcX = ((r.left + r.width / 2) / innerWidth) * 2 - 1;
    const ndcY = -(((r.top + r.height / 2) / innerHeight) * 2 - 1);
    return screenToCamera(ndcX, ndcY, SLOT_DEPTH, out);
  }

function focusGift(gift) {
  if (focus) return;
  const u = gift.userData;
  u.shakeTime = 0; gift.rotation.x = gift.rotation.z = 0;  // cancel a bounce in progress
  if (u.restY !== undefined) gift.position.y = u.restY;

  const view = { cam: camera.position.clone(), target: controls.target.clone() };
  focus = {
    gift, phase: 'in', t: 0,
    home: view,                         // camera view to return to
    from: view,                         // where the current animation starts
    giftHome: { pos: gift.position.clone(), rotY: gift.rotation.y },
    giftFrom: gift.position.clone(),
    // the gift's origin is its bottom; lift by half its height so its middle sits on the hold point
    lift: new THREE.Box3().setFromObject(gift).getCenter(new THREE.Vector3()).y - gift.position.y,
  };
  controls.enabled = false;             // no orbiting while looking at a gift
}

function unfocusGift() {
  if (!focus || focus.phase === 'out') return;
  const f = focus, home = f.giftHome.rotY;
  f.phase = 'out'; f.t = 0;
  f.from = { cam: camera.position.clone(), target: controls.target.clone() }; // start from wherever we are now
  f.giftFrom = f.gift.position.clone();
  f.rotFrom = f.gift.rotation.y;
  // its original angle, but the copy of it nearest where it is now (so it doesn't unwind 10 spins), minus `turns` spins back
  f.rotTo = home + (Math.round((f.rotFrom - home) / (Math.PI * 2)) - FOCUS.turns) * Math.PI * 2;
  if (f.gift.userData.open) f.rotTo = f.rotFrom; // an opened gift is already sitting under the tree: don't spin it on the way back
  buttonRow.hidden = true;
  itemPrompt.hidden = true;
}

function openGift() {
    if (!focus || focus.phase !== 'held') return;
    
    focus.phase = 'opening';
    focus.t = 0;

    if (focus.gift.userData.item === 'rick') {
        // "unlock" the video during this click: browsers only allow play() with sound inside a user gesture,
        // and the real play() happens ~a second later in revealGift. Pause again unless it's already been revealed.
        rick.play().then(() => { if (!rick.classList.contains('show')) rick.pause(); }).catch(() => {});
    }

    buttonRow.hidden = true;
}

import confetti from "https://esm.sh/canvas-confetti@1";
function burstConfetti(origin) {
    for (const angle of [0, 90, 180, 270]) {
        confetti({
            origin,
            angle,
            particleCount: 40,
            spread: 35,
            startVelocity: 40,
            gravity: 0.5,
            ticks: 120,
            shapes: ['star', 'square'],
            colors: [
                '#ffc94a',
                '#fff6e6',
                '#e8394f',
                '#3fb38a',
                '#4f7fe0'
            ]
        });
    }
}

import { buildMixtape, roundedRect } from './items.js';

// function revealGift(f) {
//     const g = f.gift;

//     // Capture explosion location before moving the gift
//     const explosionPos = g.position.clone();
//     explosionPos.y += f.lift; // gift center rather than bottom

//     explosionPos.project(camera); // world space position to normalized device coordinates

//     const origin = {
//         x: (explosionPos.x + 1) / 2,
//         y: (1 - explosionPos.y) / 2
//     };

//     burstConfetti(origin);

//     g.position.copy(f.giftHome.pos);
//     g.rotation.y = f.giftHome.rotY;

//     f.phase = 'revealed';
// }

// Put an HTML element just under a 3D object on screen (the element's top-center lands on that point)
const _screen = new THREE.Vector3();
function placeUnder(el, obj, drop) {
    _screen.copy(obj.position);
    _screen.y -= drop;                           // a point a bit below the object's center
    _screen.project(camera);                     // world -> -1..1 screen coordinates
    el.style.left = (_screen.x + 1) / 2 * innerWidth + 'px';
    el.style.top  = (1 - _screen.y) / 2 * innerHeight + 'px'; // screen y points down, NDC y points up
}

function revealGift(f) {
    const g = f.gift;
    const burstPos = g.position.clone();
    burstPos.y += f.lift;                      // the gift's center, where the confetti comes from

    if (g.userData.item === 'mixtape') {
        f.item = buildMixtape();               // no arguments: default sizes
        f.item.position.copy(burstPos);        // place it here instead
        f.item.lookAt(camera.position);        // turn its +z (the label side) toward the camera
        f.item.scale.setScalar(0.25);
        scene.add(f.item);
    } else if (g.userData.item === 'the book of mimmy') {
        f.item = bookOfMimmy;                  // built at startup (its drawings take a moment to load)
        f.item.position.copy(burstPos);
        f.item.lookAt(camera.position);        // cover faces the camera
        f.item.rotateX(-0.5);                  // tip the top away, like on a lectern: faces up toward the high moon
        f.item.rotateY(-0.35);                 // and start turned ~20° toward the moon, so the cover begins in the fully lit band
                                               // (measured: c = 0.90; facing straight on it's 0.82, just under the 0.84 step -> lavender)
        f.item.scale.setScalar(0.6);
        scene.add(f.item);
    } else if (g.userData.item === 'mimsy blastr') {
        f.item = mimsyBlastr;
        f.item.position.copy(burstPos);
        f.item.lookAt(camera.position);
        f.item.scale.setScalar(0.5);
        scene.add(f.item);
    }
    else if (g.userData.item === 'rick') { // plays big first; after 4 s it shrinks into the little screen (rickToSmall)
        f.item = rickScreen;
        f.item.position.copy(burstPos);
        f.item.lookAt(camera.position);
        f.item.scale.setScalar(0.35);
        f.item.visible = false;                // hidden while the big overlay plays
        scene.add(f.item);
        rick.currentTime = 0;
        rick.classList.add('show');
        rick.play().catch(() => {});
        rickTimer = setTimeout(rickToSmall, 4000);
    }
    else if (g.userData.item === 'favorite recipes') {
        f.item = favoriteRecipes;
        f.item.position.copy(burstPos);
        f.item.lookAt(camera.position);
        f.item.rotateX(-0.5);
        f.item.rotateY(-0.35);
        f.item.scale.setScalar(0.6);
        scene.add(f.item);
    }
    else if (g.userData.item === 'souplight') {
        f.item = souplight; 
        f.item.position.copy(burstPos);
        f.item.lookAt(camera.position);
        f.item.rotateX(-0.5);                  
        f.item.rotateY(-0.35);              
        f.item.scale.setScalar(0.6);
        scene.add(f.item);
    }
    if (f.item) {
        // innerHTML (not textContent) so the item name can be wrapped in a span; styled green by .item-name in soup.html
        itemPrompt.innerHTML = `${isTouch ? 'Tap' : 'Press Enter'} to add <span class="item-name">${g.userData.item}</span> to Inventory`;
            // + (f.item.userData.pages ? '<br>← → to turn the pages' : '');
            const talk = GIFT_DIALOG[g.userData.item];
            if (g.userData.item === 'rick') {
                // nothing yet: rickToSmall starts its dialog (and then the prompt) once the big video shrinks
            } else if (talk) {
                playDialog(talk, () => {itemPrompt.hidden = false;})
            } else {
                itemPrompt.hidden = false;
            }
    }

    const explosionPos = burstPos.clone().project(camera); // (project changes the vector, so use a copy)
    burstConfetti({ x: (explosionPos.x + 1) / 2, y: (1 - explosionPos.y) / 2 });

    g.position.copy(f.giftHome.pos);
    g.rotation.y = f.giftHome.rotY;

    // it's been opened: the lid comes off and sits on the ground beside the box. This happens while the camera is
    // looking at the item, so when it swings back the box under the tree is already open.
    g.userData.open = true;
    const hinge = g.userData.hinge;          // the lid's group (pivot at the lid's back edge; the lid hangs off it in +z)
    hinge.position.set(g.userData.w * 1.1 + 0.08, 0, hinge.position.z); // to the right of the box, down on the ground
    hinge.rotation.y = 0.35;                 // turned a bit, like it was tossed there

    f.phase = 'revealed';
}


// The scale that fits a slot. One pixel at that depth is 2 * halfH / innerHeight world units, so:
const SLOT_DEPTH = 2.0;
function slotScale(slot, itemWidth) {
  const halfH = SLOT_DEPTH * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const pxToWorld = (2 * halfH) / innerHeight;
  return (slot.clientWidth * 0.8 * pxToWorld) / itemWidth; // fill 80% of the box
}

// Inventory slots drawn in 3D (camera children), so items and their outlines can sit IN FRONT of the box.
// The HTML .slot divs are invisible placeholders: CSS decides their size and position (responsive),
// and every frame we measure them and draw the box there. Looks like the old CSS:
// a black border + inset "bevel" shadows (light on top/left, dark on bottom/right) + a white fill.
const SLOT_STYLE = {
  border: 3,              // px, like `border: 3px solid black`
  bevel: 5,               // px, like the 5px inset box-shadows
  borderColor: '#000000',
  fill: '#ffffff',
  light: '#cddaf2',       // inset 5px 5px (top + left)
  dark: '#2974B8',        // inset -5px -5px (bottom + right, drawn on top of the light one, like in CSS)
};
const uiMat = (color) => new THREE.MeshBasicMaterial({
  color, fog: false, toneMapped: false, // flat, exact UI colors
  depthTest: false, depthWrite: false,  // the layers sit in one plane: draw purely in renderOrder (painter's) order
});
const unitPlane = new THREE.PlaneGeometry(1, 1); // every layer is this 1x1 square, scaled to pixels

// one Group per slot; the group is scaled so that 1 local unit = 1 screen pixel
const slotBoxes = slots.map(() => {
  const box = new THREE.Group();
  const layer = (color, order) => {
    const m = new THREE.Mesh(unitPlane, uiMat(color));
    m.renderOrder = order; // after the world (0); all before item outlines (2) and item meshes (3)
    box.add(m);
    return m;
  };
  box.userData.layers = {
    border:   layer(SLOT_STYLE.borderColor, 1.0),
    fill:     layer(SLOT_STYLE.fill,        1.1),
    lightTop: layer(SLOT_STYLE.light,       1.2),
    lightLeft:layer(SLOT_STYLE.light,       1.2),
    darkRight:layer(SLOT_STYLE.dark,        1.3),
    darkBottom:layer(SLOT_STYLE.dark,       1.3),
  };
  camera.add(box); // camera child: glued to the screen
  return box;
});

// size + position one layer in pixels (x, y = its center relative to the slot center; y up)
function setRect(mesh, w, h, x, y) {
  mesh.scale.set(w, h, 1);
  mesh.position.set(x, y, 0);
}

const BG_DEPTH = SLOT_DEPTH + 0.2; // a bit further than the items
function placeSlotBoxes() {
  const halfH = BG_DEPTH * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const pxToWorld = (2 * halfH) / innerHeight;     // world units per pixel at that depth
  const { border: b, bevel: s } = SLOT_STYLE;
  slots.forEach((slot, i) => {
    const box = slotBoxes[i], L = box.userData.layers;
    box.visible = !inventoryBar.hidden;
    if (!box.visible) return;

    const r = slot.getBoundingClientRect();
    const ndcX = ((r.left + r.width / 2) / innerWidth) * 2 - 1;
    const ndcY = -(((r.top + r.height / 2) / innerHeight) * 2 - 1);
    box.position.set(ndcX * halfH * camera.aspect, ndcY * halfH, -BG_DEPTH);
    box.scale.setScalar(pxToWorld);                // from here on, children are in pixels

    const W = r.width, H = r.height;               // whole slot, border included
    const iw = W - 2 * b, ih = H - 2 * b;          // inside the border
    setRect(L.border,     W,  H,  0, 0);
    setRect(L.fill,       iw, ih, 0, 0);
    setRect(L.lightTop,   iw, s,  0, ih / 2 - s / 2);
    setRect(L.lightLeft,  s,  ih, -iw / 2 + s / 2, 0);
    setRect(L.darkRight,  s,  ih, iw / 2 - s / 2, 0);   // full height, so it covers the light band at the top-right
    setRect(L.darkBottom, iw, s,  0, -ih / 2 + s / 2);  // full width, covers the light band at the bottom-left
  });
}


updaters.push(() => placeSlotBoxes()); // every frame: follows resizes and the bar showing/hiding
const inventory = []; // every collected item: { item, slot, name, landed, hoverK, ... } (one entry per filled slot)
function collectItem() {
    const f = focus;
    if (!f || f.phase !=="revealed" || !f.item) return;
    if (f.item === rickScreen && !rickScreen.visible) return; // Enter during the big 4 s: not yet
    const item = f.item, slot = slots[f.gift.userData.index];
    inventoryBar.hidden = false;

    camera.attach(item); // reparent to camera without moving
    // draw it after the slot boxes for the whole flight (not just once it lands), so it never slips behind them.
    // Its own outline material (normal color/width for now), so the landing can fade it to pink smoothly.
    const outline = ownOutline(item, { silhouette: true });
    inventory.push({
        item, slot, t:0, outline, glow: 0, join: 0, hoverK: 0,
        name: f.gift.userData.item,
        fromPos: item.position.clone(), // this is in camera space methinks
        fromQuat: item.quaternion.clone(),
        fromScale: item.scale.x,
        toScale: slotScale(slot, item.userData.width?.() ?? 2.5), // the item's unscaled width (the mixtape is 2.5)
    });

    f.item = null; // stop spinnies
    itemPrompt.hidden = true;
    unfocusGift(); // start swinging the camera home
}
window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.repeat) collectItem();
  });

const _slotPos = new THREE.Vector3(), _identity = new THREE.Quaternion();
const INV_PINK = new THREE.Color('#ff3fa4');
const INV_HOVER = { scale: 1.15, tilt: 0.25 }; // hovered: 15% bigger, tilted 0.25 rad (~14°) to the left
const _spinQ = new THREE.Quaternion(), _hoverQ = new THREE.Quaternion();
const _yAxis = new THREE.Vector3(0, 1, 0), _zAxis = new THREE.Vector3(0, 0, 1); // z points at you, so + = counter-clockwise = leaning left
const _sharedQ = new THREE.Quaternion();
let invSpin = 0; // ONE spin angle for the whole inventory, so every item faces front at the same moment
updaters.push((dt) => {
  invSpin += dt * 0.6;                       // ~one turn every 10 s
  _sharedQ.setFromAxisAngle(_yAxis, invSpin);
  for (const entry of inventory) {
    if (entry.using) continue; // do not rotate it if its in use
    slotPoint(entry.slot, _slotPos);
    if (!entry.landed) {
      // flying: blend from where it was to its slot
      entry.t = Math.min(entry.t + dt / 0.9, 1);   // 0.9 s flight
      const e = ease(entry.t);
      entry.item.position.lerpVectors(entry.fromPos, _slotPos, e);
      entry.item.quaternion.slerpQuaternions(entry.fromQuat, _identity, e); // identity in camera space = facing you
      entry.item.scale.setScalar(lerp(entry.fromScale, entry.toScale, e));
      if (entry.t === 1) {
        entry.landed = true;
        entry.outlineFrom = entry.outline.uniforms.uColor.value.clone(); // the pink fades in from this
      }
    } else {
      // landed: outline fades + grows to thick hot pink over ~0.4 s
      if (entry.glow < 1) {
        entry.glow = Math.min(entry.glow + dt / 0.4, 1);
        const g = ease(entry.glow);
        entry.outline.uniforms.uColor.value.lerpColors(entry.outlineFrom, INV_PINK, g);
        entry.outline.uniforms.uWidthScale.value = lerp(1, 3, g);
      }

      // hover: hoverK eases toward 1 while the mouse is over this slot's div, back to 0 when it leaves
      const target = entry.slot.matches(':hover') ? 1 : 0;
      entry.hoverK += (target - entry.hoverK) * (1 - Math.exp(-dt * 12)); // smooth, same speed at any frame rate

      // join the shared spin: a new item lands facing front, then blends into the shared rotation over ~0.6 s
      // (snapping straight to the shared angle would make it jump)
      entry.join = Math.min(entry.join + dt / 0.6, 1);
      _spinQ.slerpQuaternions(_identity, entry.item.userData.spins === false ? _identity : _sharedQ, ease(entry.join)); // spins:false items stay facing front
      _hoverQ.setFromAxisAngle(_zAxis, INV_HOVER.tilt);
      entry.item.quaternion.slerpQuaternions(_spinQ, _hoverQ, entry.hoverK); // spinning <-> facing forward, tilted
      entry.item.scale.setScalar(entry.toScale * lerp(1, INV_HOVER.scale, entry.hoverK));
      entry.item.position.copy(_slotPos);         // stay pinned (follows a window resize)
    }
  }
});

const _hold = new THREE.Vector3();
updaters.push((dt) => {
    if (!focus) return;
    const f = focus, g = f.gift;
    f.t = Math.min(f.t + dt / FOCUS.duration, 1);
    const e = ease(f.t);

    if (f.phase === 'in') {
        swingCamera(f.from.cam, f.from.target, FOCUS.camera, FOCUS.target, e);
        holdPoint(_hold).y -= f.lift;
        g.position.lerpVectors(f.giftFrom, _hold, e);
        g.rotation.y = f.giftHome.rotY + e * Math.PI * 2 * FOCUS.turns; // spins as it flies
        if (f.t === 1) f.phase = 'held';
    } else if (f.phase === 'held') {
        buttonRow.hidden = false; 
        holdPoint(_hold).y -= f.lift;     // stay put (also follows a window resize or phone rotation)
        g.position.copy(_hold);
        g.rotation.y += FOCUS.idleSpin * dt;

    } else if (f.phase === 'opening') {
        // Keep the gift in front of the camera
        holdPoint(_hold).y -= f.lift;
        g.position.copy(_hold);

        // Increasing shake amplitude
        const amplitude = 0.06 * f.t ** 2;

        g.position.x += amplitude * Math.sin(f.t * 100);
        g.position.y += amplitude * Math.cos(f.t * 120);
        g.position.z += amplitude * Math.cos(f.t * 140);
        // gift.position.y = u.restY + arc * SHAKE.height;
        // gift.rotation.z = wiggle * arc * SHAKE.tilt * 0.3;
        // gift.rotation.x = wiggle* arc * SHAKE.tilt;

        if (f.t >= 1) {
            revealGift(f);
        }
    } else if (f.phase == 'revealed') {
        if (f.item && f.item.userData.spins !== false) f.item.rotateY(dt * 0.6); // slow spin: ~one turn every 10 s (set userData.spins = false on an item to keep it still)
        if (f.item) placeUnder(itemPrompt, f.item, f.item.userData.promptDrop ?? 0.3); // ≈ half the item's height + a gap
        // const g = f.gift;
        // if (g.userData.item == 'casette') {
        //     const item = buildCasette();
        //     const pos = g.position.clone();
        //     item.position.copy(pos);
        //     scene.add(item);
        // }
    }
    else { // 'out'
        swingCamera(f.from.cam, f.from.target, f.home.cam, f.home.target, e);
        g.position.lerpVectors(f.giftFrom, f.giftHome.pos, e);
        g.rotation.y = lerp(f.rotFrom, f.rotTo, e);
        if (f.t === 1) { focus = null; controls.enabled = true; } // back home: hand control back
    }
});

// "Press I to add to Inventory" text, shown under a revealed item (styled by .item-prompt in soup.html)
const itemPrompt = document.createElement('div');
itemPrompt.className = 'item-prompt';
itemPrompt.textContent = 'Press I to add to Inventory';
itemPrompt.hidden = true;
document.body.appendChild(itemPrompt);

// put the gift back button; Esc does the same
const buttonRow = document.createElement('div');
buttonRow.className = 'btn-row';
const closeButton = document.createElement('button');
closeButton.className = 'retro-btn';
closeButton.classList.add('retro-btn-pink');
closeButton.textContent = 'put the gift back';
closeButton.setAttribute('aria-label', 'Put the gift back');
buttonRow.hidden = true;
closeButton.addEventListener('click', unfocusGift);

const openButton = document.createElement('button');
openButton.className = 'retro-btn';
openButton.textContent = 'open the gift';
openButton.setAttribute('aria-label', 'Open the gift');
openButton.addEventListener('click', openGift);

buttonRow.appendChild(closeButton);
buttonRow.appendChild(openButton);
bottomHud.prepend(buttonRow); // first child = on top of the inventory row
window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (rick.classList.contains('show')) return rick.click(); // same as clicking the big video: shrink it
    unfocusGift();
});

// the yellow gift's video: in the page from the start (invisible, scale 0) so it preloads; .show pops it up (CSS in soup.html)
const rick = document.createElement('video');
rick.id = 'rick';
rick.src = 'rick.mp4';
rick.preload = 'auto';    // start downloading now so it plays right away
rick.playsInline = true;  // iOS: play in the page, not fullscreen
rick.loop = true;         // it keeps playing in the inventory
document.body.appendChild(rick);

// the small version: a little screen whose texture IS the same <video>, so big and small always show the same playback
const rickTex = new THREE.VideoTexture(rick);
rickTex.colorSpace = THREE.SRGBColorSpace;
const RICK_W = 1.6, RICK_H = 0.9;                    // 16:9, like rick.mp4 (854x480)
const rickFrame = toonMaterial({ color: '#2b2a33' });
const rickScreen = new THREE.Mesh(
    new THREE.BoxGeometry(RICK_W, RICK_H, 0.08),
    [rickFrame, rickFrame, rickFrame, rickFrame,
     new THREE.MeshBasicMaterial({ map: rickTex }),  // box face 4 = +z = the front: the video
     rickFrame]);
addOutlines(rickScreen, '#2a1f3d');
Object.assign(rickScreen.userData, { width: () => RICK_W, spins: false, promptDrop: 0.4 });
let rickTimer = null;

// big overlay -> the little screen in front of the camera, then the dialog, then "add to inventory"
function rickToSmall() {
    clearTimeout(rickTimer);
    if (focus?.item !== rickScreen || rickScreen.visible) return;
    rick.classList.remove('show');
    rickScreen.visible = true;
    playDialog(GIFT_DIALOG['rick'], () => { itemPrompt.hidden = false; });
}
rick.addEventListener('click', () => {
    if (focus?.item === rickScreen) rickToSmall();   // still opening the gift: skip ahead to the small screen
    else rick.classList.remove('show');              // opened from the inventory: back to the little square
});

const canvas = renderer.domElement;
let downX = 0, downY = 0;

let previous = null;
canvas.addEventListener('pointermove', (e) => {
  if (focus) { hovered = previous = null; canvas.style.cursor = ''; return; } // no hover bounce while a gift is out
  hovered = pickGift(e);
  canvas.style.cursor = hovered ? 'pointer' : '';
  if (hovered && !(hovered === previous)) shakeGift(hovered);
  previous = hovered;
});
canvas.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
canvas.addEventListener('pointerup', (e) => {
  if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return; // it was a drag not a click
  if (e.pointerType === 'touch' && focus?.phase === 'revealed' && focus.item) { collectItem(); return; } // tap anywhere on the scene
  const gift = pickGift(e);
  if (gift && !focus && !using) focusGift(gift); // not while a gift or an inventory item is out
});




// ---------------------------------------------------------------------------
// Build gifts
// ---------------------------------------------------------------------------
import { buildBook, buildCartridge } from './items.js';
const bookOfMimmy = await buildBook(['mimmy1.png', 'mimmy2.png', 'mimmy3.png', 'mimmy4.png', 'mimmy5.png', 'mimmy6.png', 'mimmy7.png'], { coverImage: 'mimmybook.png' });
Object.assign(bookOfMimmy.userData, {
    pages: true,                                      // the reveal prompt adds the arrow-key hint
    promptDrop: 0.55,                                 // the prompt goes this far below its center (it's taller than the mixtape)
    width: () => (bookOfMimmy.userData.closed ? 1.4 : 2.2), // unscaled size of its biggest side (closed it's taller than wide), for sizing it into an inventory slot
});
updaters.push((dt) => bookOfMimmy.userData.update(dt)); // animates page turns
window.addEventListener('keydown', (e) => {
    // const revealed = focus?.phase === 'revealed' && focus.item === bookOfMimmy;  // just came out of its gift
    const book = using?.phase === 'held' ? using.entry.item : null;     // clicked from the inventory
    if (!book) return;      // checked first: favoriteRecipes isn't declared yet while assets load (keys can fire then)
    if (book !== bookOfMimmy && book !== favoriteRecipes) return;     // any other item: arrows do nothing
    if (e.key === 'ArrowRight') book.userData.next();
    if (e.key === 'ArrowLeft') book.userData.prev();
});

const mimsyBlastr = await buildCartridge({ labelImage: 'mimsy-blastr.png' });

const souplight = await buildBook(['souplight1.png'], {coverImage: 'souplight.png', coverColor: '#000000'});
Object.assign(souplight.userData, {
    promptDrop: 0.55,   // same as the book of mimmy: clears the bottom of a book at 0.6 scale
    width: () => (souplight.userData.closed ? 1.4 : 2.2), // closed it's taller than wide; open it's a two-page spread
});
updaters.push((dt) => souplight.userData.update(dt)); // animates the cover opening/closing

const favoriteRecipes = await buildBook([
    'roasted-vegetables-tahini.png', 'pao-de-queijo.png', 'lemon-ricotta-pancakes.png',
    'white-bean-pasta-crispy-tofu-1.png', 'white-bean-pasta-crispy-tofu-2.png', 'matar-paneer.png',
], { coverImage: 'recipescover.png', coverColor: '#f8f4ec' });  // cover color = recipescover.png's background
Object.assign(favoriteRecipes.userData, {
    pages: true,
    promptDrop: 0.55,
    width: () => (favoriteRecipes.userData.closed ? 1.4 : 2.2),
});
updaters.push((dt) => favoriteRecipes.userData.update(dt)); // animates page turns


// inventory use handlers  -------------

slots.forEach((slot) => {
    slot.addEventListener('click', () => {
        const entry = inventory.find(e => e.slot === slot);
        if (!entry || !entry.landed || focus || using) return;
        useItem(entry);
    });
});

const _dummy = new THREE.Object3D(), _readPos = new THREE.Vector3(), _readQuat = new THREE.Quaternion();

// where mimmy book sits while were reading it 
function readingPose(outPos, outQuat) {
    holdPoint(outPos);
    _dummy.position.copy(outPos);
    _dummy.lookAt(camera.position);
    _dummy.rotateX(-0.4);
    _dummy.rotateY(-0.25);
    outQuat.copy(_dummy.quaternion);
}

const MIXTAPE_URL = 'https://open.spotify.com/playlist/4YQFboa4M98KofXL8BRM95';

function useItem(entry) {
    if (using) return;
    if (entry.name === 'mixtape') { window.open(MIXTAPE_URL, '_blank', 'noopener'); return; }
    if (entry.name === 'rick') { rick.classList.add('show'); rick.play().catch(() => {}); return; } // the little screen -> big again
    if (entry.item === mimsyBlastr) return useCartridge(entry);
    if (using || !['the book of mimmy', 'souplight', 'favorite recipes'].includes(entry.name)) return;
    if (entry.item === souplight) {   // download the ebook right on the click (counts as user-initiated, so it isn't blocked)
        const a = document.createElement('a');
        a.href = 'souplight.epub';
        a.download = 'souplight.epub'; // save it instead of navigating to it
        a.click();
    }
    const item = entry.item; 
    scene.attach(item); // out of camera space and into world space
    entry.using = true;
    const view = { cam: camera.position.clone(), target: controls.target.clone() };
    using = {
        entry, phase: 'in', t: 0,
        home: view, from: view,
        fromPos: item.position.clone(), fromQuat: item.quaternion.clone(), fromScale: item.scale.x,
    };
    controls.enabled = false;
}

function stopUsing() {
    if (!using || using.phase !== 'held') return;
    const u = using, item = u.entry.item;
    camera.attach(item);  // back into camera space for the trip to its slot (it rides along with the camera swing)
    u.phase = 'out'; u.t = 0;
    u.from = { cam: camera.position.clone(), target: controls.target.clone() };
    u.fromPos = item.position.clone(); u.fromQuat = item.quaternion.clone(); u.fromScale = item.scale.x;
    if (item === souplight && !souplight.userData.closed) souplight.userData.prev(); // close it first, so width() sizes it as closed
    u.toScale = slotScale(u.entry.slot, item.userData.width?.() ?? 2.5); // open or closed changes its size
    putBackButton.hidden = true;
    playButton.hidden = true;
    pagePrompt.hidden = true;
}

updaters.push((dt) => {
    if (!using) return;
    const u = using, item = u.entry.item;

    if (u.kind === 'cart') {
        if (u.phase === 'in') {
            u.t = Math.min(u.t + dt / FOCUS.duration, 1);
            const e = ease(u.t);
            // gameboy.scale.setScalar(GB_SCALE * Math.min(u.t * 3, 1));
            u.curve.getPoint(e, item.position);
            item.quaternion.slerpQuaternions(u.fromQuat, _slotQuat, e);
            item.scale.setScalar(lerp(u.fromScale, CART_IN_SLOT_SCALE, e));
            if (u.t === 1) { u.phase = 'insert'; u.t = -0.25; }
        } else if (u.phase === 'insert') {
            u.t = Math.min(u.t + dt / 0.4, 1);
            item.position.lerpVectors(SLOT.beforeInsert, SLOT.slot, easeBackIn(Math.max(u.t, 0)));
            if (u.t === 1) { u.phase = 'settle'; u.t = -0.15; }
        } else if (u.phase === 'settle') {
            u.t = Math.min(u.t + dt / 0.6, 1);                           // 0.6 s turn
            gameboy.rotation.x = lerp(GB_TILT, 0, ease(Math.max(u.t, 0)));
            if (u.t === 1) { 
                u.phase = 'held'; 
                putBackButton.hidden = false; 
                const tab = window.open(MIMSYBLASTR_URL, '_blank');
                if (!tab) playButton.hidden = false;
            }
        } else if (u.phase === 'out') {                        // fly back to its inventory slot, Game Boy shrinks away
            u.t = Math.min(u.t + dt / FOCUS.duration, 1);
            const e = ease(u.t);
            slotPoint(u.entry.slot, _slotPos);                 // camera space again (stopUsing did camera.attach)
            item.position.lerpVectors(u.fromPos, _slotPos, e);
            item.quaternion.slerpQuaternions(u.fromQuat, _identity, e);
            item.scale.setScalar(lerp(u.fromScale, u.toScale, e));
            gameboy.scale.setScalar(GB_SCALE * (1 - e));
            if (u.t === 1) {
                gameboy.rotation.x = GB_TILT;                  // re-tilt for the next insert
                u.entry.using = false;
                u.entry.join = 0;
                u.entry.toScale = u.toScale;
                using = null;
                controls.enabled = true;
            }
        }
        return;
    }

    u.t = Math.min(u.t + dt / FOCUS.duration, 1);
    const e = ease(u.t);

    if (u.phase === 'in') {
            swingCamera(u.from.cam, u.from.target, FOCUS.camera, FOCUS.target, e);
            readingPose(_readPos, _readQuat);
            item.position.lerpVectors(u.fromPos, _readPos, e);
            item.quaternion.slerpQuaternions(u.fromQuat, _readQuat, e);
            item.scale.setScalar(lerp(u.fromScale, 0.6, e));      // 0.6 = the size it had out of its gift
            if (u.t === 1) {
                u.phase = 'held';
                if (item === souplight && souplight.userData.closed) souplight.userData.next(); // flip the cover open to the page
            }
    }else if (u.phase === 'held') {                          // still, no spin: read with the arrow keys
        readingPose(item.position, item.quaternion);
        putBackButton.hidden = false;
        if (item === bookOfMimmy || item === favoriteRecipes) { // page-turning instructions just above the book
            pagePrompt.hidden = false;
            placeUnder(pagePrompt, item, -0.55);        // negative drop = above its center (~half the book's height + a gap)
        }

    } else if (u.phase === 'out') {                          // camera swings home, book flies back to its slot
        swingCamera(u.from.cam, u.from.target, u.home.cam, u.home.target, e);
        slotPoint(u.entry.slot, _slotPos);                  // camera space: the book is a camera child again
        item.position.lerpVectors(u.fromPos, _slotPos, e);
        item.quaternion.slerpQuaternions(u.fromQuat, _identity, e); // facing front, like it sits in its slot
        item.scale.setScalar(lerp(u.fromScale, u.toScale, e));
        if (u.t === 1) {                                    // back in its box: hand it back to the inventory updater
            u.entry.using = false;
            u.entry.join = 0;                               // blends back into the shared spin instead of snapping
            u.entry.toScale = u.toScale;
            using = null;
            controls.enabled = true;
        }
    }
});

// page-turning instructions shown above the book while you read it (same blinking pixel style as the item prompt)
const pagePrompt = document.createElement('div');
pagePrompt.className = 'item-prompt';
pagePrompt.textContent = 'Press ← → to turn the page';
pagePrompt.style.transform = 'translate(-50%, -100%)'; // placeUnder puts the TOP-center on the point; shift up so the BOTTOM sits there instead
pagePrompt.style.color = '#fff6e4';                    // off-white: this one sits over the dark sky, not the snow
pagePrompt.hidden = true;
document.body.appendChild(pagePrompt);

// "put it back" button (shown while you're using an item); Esc does the same
const putBackButton = document.createElement('button');
putBackButton.className = 'retro-btn retro-btn-pink';
putBackButton.textContent = 'put it back';
putBackButton.setAttribute('aria-label', 'Put it back in the inventory');
putBackButton.hidden = true;
putBackButton.addEventListener('click', stopUsing);
bottomHud.prepend(putBackButton);             // in the bottom stack, above the inventory row
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') stopUsing(); });


const playButton = document.createElement('button');
playButton.className = 'retro-btn retro-btn-pink';
playButton.textContent = 'play';
playButton.hidden = true;
playButton.addEventListener('click', () => window.open(MIMSY_URL, '_blank'));
bottomHud.prepend(playButton);

// ---------------------------------------------------------------------------
// TEMP: cartridge draft. Remove once it's in the red mimsy gift.
// ---------------------------------------------------------------------------
// import { buildCartridge } from './items.js';
// const draftCart = await buildCartridge(); // try: buildCartridge({ color: '#e8394f' }), or { labelImage: 'mimsyblastr.png' } when your art is ready
// draftCart.position.set(3.3, 2.6, 4.9);    // in front of the starting camera
// draftCart.lookAt(camera.position);        // front (label) faces the camera
// scene.add(draftCart);
// // controls.target.copy(draftCart.position); controls.update(); // TEMP: uncomment to orbit around it while tweaking
// window.draftCart = draftCart;             // TEMP: poke at it in the console

// -- Intro ------------------------------------------------------------------
// the page opens looking up at the sky with the MERRY SOUPMAS title (drawn by title.js);
// once the letters land, "Press A to continue" shows. A floats the title away
// and swings the camera down to the tree.
// phases: 'title' (letters popping in) -> 'waiting' (prompt showing) -> 'panning' -> 'done'
const INTRO = {
  homeCam: new THREE.Vector3(6, 3.5, 9),    // the normal view the pan ends on
  homeTarget: new THREE.Vector3(0, 1.6, 0),
  panTime: 3,                                // seconds for the swing down
};
const intro = { phase: 'title', t: 0, from: null };

// letters have landed: show the prompt and start listening for A (or a tap)
setTimeout(() => {
  if (isTouch) title.prompt.textContent = 'Tap to continue';
  title.prompt.style.visibility = 'visible';
  intro.phase = 'waiting';
}, title.duration * 1000);

function startIntroPan() {
  if (intro.phase !== 'waiting') return;
  intro.phase = 'panning';                   // first, so a second press can't start a second pan
  title.prompt.style.visibility = 'hidden';
  document.getElementById('title-screen').classList.add('leaving'); // floats up and fades (see #title-screen.leaving)
  intro.from = { cam: camera.position.clone(), target: controls.target.clone() };
  intro.t = 0;
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.repeat) startIntroPan();
});
window.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch') startIntroPan();    // a tap anywhere on the screen
});

updaters.push((dt) => {
  if (intro.phase !== 'panning') return;
  intro.t = Math.min(intro.t + dt / INTRO.panTime, 1);
  swingCamera(intro.from.cam, intro.from.target, INTRO.homeCam, INTRO.homeTarget, ease(intro.t));
  if (intro.t === 1) {
    intro.phase = 'done';
    controls.maxPolarAngle = Math.PI * 0.53; // back to "never dip below ground"
    document.getElementById('title-screen').hidden = true;
    introDone();
  }
});

function playDialog(lines, onDone) {
       // Create this
    // <div id="dialog">
    //     <div id="dialog-content">
    //         <img src="pixel-nati.png"></img>
    //         <div>
    //             <div id="dialog-name">NATI</div>
    //             <div id="dialog-text" id="text">Welcome to your xmastree.</div>
    //             <div id="dialog-next" id="next">&#9660;</div>
    //         </div>
    //     </div>
    // </div>
    const dialog = document.createElement('div');
    dialog.id = 'dialog';

    const dialogContent = document.createElement('div');
    dialogContent.id = 'dialog-content';
    dialog.appendChild(dialogContent);

    const img = document.createElement('img');
    dialogContent.appendChild(img);

    const dialogGroup = document.createElement('div');
    dialogContent.appendChild(dialogGroup);

    const name = document.createElement('div');
    name.id = 'dialog-name';
    dialogGroup.appendChild(name);
    const text = document.createElement('div');
    text.id = 'dialog-text';
    dialogGroup.appendChild(text);
    const next = document.createElement('div');
    next.id = 'dialog-next';
    dialogGroup.appendChild(next);

    const typed = document.createElement('span');
    text.appendChild(typed);
    const answer = document.createElement('input');
    answer.id = 'dialog-answer';
    answer.maxLength = 20;
    answer.autocomplete = 'off';
    answer.spellcheck = false;
    answer.hidden = true;
    text.appendChild(answer);
    const reply = document.createElement('span');        // what they've typed, drawn as plain text...
    const replyText = document.createElement('span');
    const cursor = document.createElement('span');       // ...followed by a blinking _
    cursor.className = 'dialog-cursor';
    cursor.textContent = '_';
    reply.append(replyText, cursor);
    reply.hidden = true;
    text.appendChild(reply);
    answer.addEventListener('input', () => { replyText.textContent = answer.value; });
    let guess = '';
    
    document.body.appendChild(dialog);

    img.src = lines[0].img;
    name.textContent = lines[0].who.toUpperCase();
    dialogContent.classList.toggle('right', lines[0].side === 'right');
    next.textContent = '▼';

    let line = 0, chars = 0;
    function tick() {
        typed.textContent = lines[line].text.slice(0, ++chars);
        const done = chars >= lines[line].text.length;
        next.style.visibility = done ? "visible" : "hidden";
        if (done && lines[line].ask) { answer.hidden = false; reply.hidden = false; answer.focus(); }
        if (!done) setTimeout(tick, 18);
    }
    function advance() {
        if (chars < lines[line].text.length) { chars = lines[line].text.length - 1; return; }
        if (lines[line].ask) {
            if (!answer.value.trim()) { answer.focus(); return; }  // nothing typed yet: stay
            guess = answer.value.trim();
            answer.hidden = true; answer.value = '';
            reply.hidden = true; replyText.textContent = '';
            if (guess.toLowerCase() !== 'nati' && guess.toLowerCase() !== 'natalia') {   // wrong: stay on this line and retype it with the retry wording
                lines[line].text = lines[line].retryText;
                chars = 0;
                tick();
                return;
            }
        }
        if (line === lines.length - 1) {     // that was the last line: close the dialog
            dialog.remove();
            window.removeEventListener('keydown', onKey, true);
            onDone?.();
            return;
        }
        line++; chars = 0;
        name.textContent = lines[line].who.toUpperCase();
        dialogContent.classList.toggle('right', lines[line].side === 'right'); // portrait on the right, text on the left
        img.src = lines[line].img;
        // if (lines[line].hidden) {
        //     img.src = 'pixel-nati-hidden.png';
        // }
        // else if (lines[line].who === 'nati') {
        //     img.src = 'pixel-nati.png';
        // }
        tick();
    }
    dialogContent.onclick = (e) => { if (e.target !== answer) advance(); };  // clicking into the box shouldn't skip it
    answer.addEventListener('keydown', (e) => {
        e.stopPropagation();                // typed letters must not reach the window's key handlers (e.g. "Press A")
        if (e.key === 'Enter') advance();
    });
    const onKey = (e) => {
        if (e.key !== 'Enter' || e.repeat || e.target === answer) return;
        e.stopImmediatePropagation();
        advance();
    };
    window.addEventListener('keydown', onKey, true);

    tick();
}

// once the tree is in view
function introDone() {
    playDialog([
        { who: "secret sanyo", img: 'pixel-nati-hidden.png',   hidden: true, text: "Soup, welcome to your XMAS tree!" },
        { who: "secret sanyo", img: 'pixel-nati-hidden.png',  hidden: true, text: "Before you can explore and start opening your gifts... can you guess who I am?" },
        { who: "soup", img: 'pixel-soup-serious.png', side: "right", text: "Hmm, let me think..."},
        { who: "soup", img: 'pixel-soup-smile.png', side: "right", text: "I think it's ", ask: true, retryText: "Hmm, no... maybe it's " }, // retryText: retyped after a wrong guess
        { who: "nati", img: 'pixel-nati.png',   reveal: true, text: "It's me, Nati! You got it!" },
        { who: "nati", img: 'pixel-nati-serious.png',    text: "Drag to pan around the tree, and click your presents to see what's inside!" },
    ], () => { controls.enabled = true; });
}


// GAMEBOY FOR MIMSY BLASTR
import { buildGameboy } from './gameboy.js';
const gameboy = await buildGameboy();          // buildGameboy({ colors: { body: '#ff8fb1' } })
camera.add(gameboy);
screenToCamera(0, 0.15, 5, gameboy.position);
const GB_TILT = 0.5;
const MIMSYBLASTR_URL = 'mimsyblastr.html';
gameboy.rotation.set(GB_TILT, 0, 0); 
gameboy.scale.setScalar(0); 
const GB_SCALE = 0.5; 

// from Snokke's cartridges-config.ts, in the Game Boy's own (local) space
const SLOT = {
    middle:       new THREE.Vector3(-2.6, 3.6, 1.2),
    beforeInsert: new THREE.Vector3(0, 2.8, -0.28),
    slot:         new THREE.Vector3(0, 1.03, -0.28),
  };
const CART_IN_SLOT_SCALE = 1.25; 

const _slotQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI, 0)); // label facing back

function easeBackIn(t) {
    const c1 = 1.70158;
    return (c1 + 1) * t * t * t - c1 * t * t;
}

function useCartridge(entry) {
    const cart = entry.item;
    entry.using = true;
    gameboy.scale.setScalar(GB_SCALE);
    gameboy.attach(cart);
    using = {
        entry, kind: 'cart', phase: 'in', t:0,
        curve: new THREE.QuadraticBezierCurve3(cart.position.clone(), SLOT.middle, SLOT.beforeInsert),
        fromQuat: cart.quaternion.clone(), 
        fromScale: cart.scale.x,
    };
    controls.enabled = false;
}