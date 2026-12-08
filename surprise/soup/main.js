import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { toonMaterial, makeRamp, addOutlines, setOutlineResolution } from './toon.js';
import { createSky, SKY } from './sky.js';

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
scene.fog = new THREE.Fog(SKY.horizon, 18, 45); // far ground fades into the horizon glow

const camera = new THREE.PerspectiveCamera(
    45, // vertical
    window.innerWidth / window.innerHeight, // aspect
    0.1, // near plane
    200 // far plane
);
camera.position.set(6, 3.5, 9);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.6, 0); // center of the orbiting -- TODO: set to middle of tree

controls.enableDamping = true;
controls.minDistance = 4;
controls.maxDistance = 25;
controls.maxPolarAngle = Math.PI * 0.53; // never dip below ground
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
    { w: 0.55, h: 0.55, d: 0.55, pattern: 'mimsy', bg: '#e8394f', fg: '#f3e9d2' }, // cherry red   (was #a3122a)
    { w: 0.38, h: 0.55, d: 0.38, pattern: 'dots',    bg: '#3fb38a', fg: '#f6d37a' }, // mint         (was #1e4d3a)
    { w: 0.80, h: 0.25, d: 0.45, pattern: 'plaid',   bg: '#4f7fe0', fg: '#e8eefc' }, // sky blue     (was #2a3f7a)
    { w: 0.45, h: 0.35, d: 0.45, pattern: 'dots',    bg: '#fff6e6', fg: '#b3122e' }, // bright cream (was #f2ece0)
    { w: 0.30, h: 0.30, d: 0.30, pattern: 'stripes', bg: '#ffc94a', fg: '#7a1f4d' }, // butter yellow (was #d4a73a)
    { w: 0.60, h: 0.30, d: 0.40, pattern: 'plaid',   bg: '#d95599', fg: '#ffd9e6' }, // raspberry    (was #7a1f4d)
];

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
    // addOutlines(gift, '#0e313b');
    gifts.push(gift);
};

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
  camera: new THREE.Vector3(10.3, 2.49, 5.39), // where the camera goes
  target: new THREE.Vector3(-5, 1.6, 3),       // where it looks
  duration: 1.2,  // seconds for the swing in (and back out)
  distance: 2.2,  // how far in front of the camera the gift floats (smaller = bigger on screen)
  screenX: -0.4,  // desktop: -1 = left edge, 0 = center, 1 = right edge. Phones (tall screens) always center.
  turns: 2,       // full spins during the flight
  idleSpin: 0.6,  // radians per second while it floats
};

let focus = null; // the gift being looked at, plus everything needed to put it back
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

// The world-space point where the gift should float: `distance` in front of the camera, shifted left on desktop.
function holdPoint(out) {
  const d = FOCUS.distance;
  const halfWidth = d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect; // half the screen width, at that depth
  const x = camera.aspect < 1 ? 0 : FOCUS.screenX * halfWidth;
  return camera.localToWorld(out.set(x, 0, -d)); // camera space: -z is straight ahead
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
  buttonRow.hidden = false;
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
  buttonRow.hidden = true;
}

function openGift() {
    if (!focus || focus.phase !== 'held') return;
    
    focus.phase = 'opening';
    focus.t = 0;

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

function revealGift(f) {
    const g = f.gift;

    // Capture explosion location before moving the gift
    const explosionPos = g.position.clone();
    explosionPos.y += f.lift; // gift center rather than bottom

    explosionPos.project(camera); // world space position to normalized device coordinates

    const origin = {
        x: (explosionPos.x + 1) / 2,
        y: (1 - explosionPos.y) / 2
    };

    burstConfetti(origin);

    g.position.copy(f.giftHome.pos);
    g.rotation.y = f.giftHome.rotY;

    f.phase = 'revealed';
}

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
        
    }
    else { // 'out'
        swingCamera(f.from.cam, f.from.target, f.home.cam, f.home.target, e);
        g.position.lerpVectors(f.giftFrom, f.giftHome.pos, e);
        g.rotation.y = lerp(f.rotFrom, f.rotTo, e);
        if (f.t === 1) { focus = null; controls.enabled = true; } // back home: hand control back
    }
});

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
document.body.appendChild(buttonRow);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') unfocusGift(); });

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
  const gift = pickGift(e);
  if (gift && !focus) focusGift(gift);
});



// casette trial
import {clayBox} from './gifts.js';

const h = 1.5;
const w = 2.5;
const d = 0.4; // chunky
const casette = new THREE.Group();
casette.position.set(3.3, 2.6, 4.9); // TEMP: ~5 units in front of the starting camera, centered on screen

const casetteMat = toonMaterial({color: '#b9a8ec'}); // soft lavender shell
const casetteYellowMat = toonMaterial({color: '#eed82a'});
const casetteBody = new THREE.Mesh(clayBox(w, h, d, 0.12, 0, 0.012), casetteMat); // shell: radius 0.12, lumpier clay (0.012)

casette.add(casetteBody);

controls.target.copy(casette.position); // TEMP: orbit around the cassette while building it
controls.update();
scene.add(casette);


const axes = new THREE.AxesHelper(2);   // 2 = line length
casette.add(axes);                      // attach to the cassette: shows ITS local axes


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
const trapezoidMesh = new THREE.Mesh( trapezoidGeometry, casetteMat  );
trapezoidMesh.position.z = d / 2 - 0.1; 
trapezoidMesh.position.y = -h / 2 + extrudeSettings.bevelSize; // bevelled bottom lands exactly on the bottom edge
casette.add(trapezoidMesh);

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
    const strip = new THREE.Mesh(clayBox(s.sx, s.sy, rimD, rimR, s.x + s.y, 0.012), casetteMat);
    strip.position.set(s.x, s.y, rimZ);
    casette.add(strip);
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
casette.add(label);

// -- Window: black rectangle in the yellow stripe --
const winW = w * 0.5, winH = labelH * 0.34; // 3/4 of the yellow stripe's height
const windowMesh = new THREE.Mesh(clayBox(winW, winH, 0.08, 0.035, 3, 0.008), toonMaterial({ color: '#2e2448' })); // deep plum, rounder
windowMesh.position.z = d / 2 + 0.01;
casette.add(windowMesh);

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
  casette.add(reel);
  reels.push(reel);
}

// toon outlines on every piece except the flat label (a plane has no 'outward' to push the outline along)
addOutlines(casette, mesh => mesh === label ? null : '#2a1f3d');