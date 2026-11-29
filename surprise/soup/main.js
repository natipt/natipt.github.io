import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// -- Renderer --
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

// -- Scene & Cam -- 
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b1026');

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
// controls.maxPolarAngle = Math.PI * 0.48; // never dip below ground
controls.update();

// -- Loop --
const timer = new THREE.Timer();
timer.connect(document);
const updaters = [];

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
})

// -- the ground --
const { smoothstep } = THREE.MathUtils;
import { SimplexNoise } from 'three/addons/math/SimplexNoise.js';

// TODO: add seed maybe
const simplex = new SimplexNoise();

function groundHeight(x,z) {
    const r = Math.hypot(x, z);

    // simplex.noise(x * frequency, z * frequency) * amplitude;
    let h = (simplex.noise(x * 0.2, z * 0.2) * 0.25 
        + simplex.noise(x * 0.05, z * 0.05) * 1.0) * smoothstep(r, 3, 5); 
    // let h = smoothstep(r, 0.5, 6.0);
    return h;
}

const snowMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true,
    color: '#ffffff', 
    roughness: 0.92, 
    metalness: 0.0,
    sheen: 1, sheenColor: '#bcd3ff', sheenRoughness: 0.6,
});

function CreateGround() {
    const size = 60, segments = 180;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);

    geo.rotateX(-Math.PI / 2);

    // deform ground to be moundy and also add white on the highs and blue on the lows
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const low = new THREE.Color('#8696b2'), high = new THREE.Color('#ced8e9'), c = new THREE.Color();
    for (let i = 0; i < pos.count; i ++) {
        pos.setY(i, groundHeight(pos.getX(i), pos.getZ(i)));
        c.lerpColors(low, high, smoothstep(pos.getY(i), -1.0, 0.7));
        c.toArray(colors, i * 3);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // TODO: ADD GLITTER !!
    // TODO: maybe even add sled tracks??
    const ground = new THREE.Mesh(geo, snowMaterial);
    ground.receiveShadow = true;
    ground.name = 'ground';
    return ground;
}

scene.add(CreateGround());

const tempFill = new THREE.HemisphereLight('#ffffff', '#8899bb', 1.0);
const tempSun = new THREE.DirectionalLight('#ffffff', 1.5);
tempSun.castShadow = true;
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
    snowCover: 0.8, // how far down the top of each tier the snow reaches
    snowThickness: 0.07,
    snowRows: 24, // grid rows tip to edge
};
TREE.foliageBottom = groundY + TREE.trunkVisible;
TREE.top = TREE.foliageBottom + Math.max(...TREE.tiers.map(t => t.bottom + t.height)); // tip of the tree

// trunk
const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.4, TREE.trunkHeight, 14), // radius top, radius bot, height, radial segments
    new THREE.MeshStandardMaterial({
        color: '#4a2f1d',
        roughness: 0.95
    })
);
trunk.position.y = groundY - TREE.trunkSink + TREE.trunkHeight / 2; // CylinderGeometry is centered
trunk.castShadow = true;
scene.add(trunk);

const foliageMaterial = new THREE.MeshStandardMaterial({
    color: '#1d5236', 
    roughness: 0.85,
});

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

    return (y, theta) => {
        const lobe = Math.abs(Math.sin(n * (theta + seed) / 2)) ** lobeRoundness; // 1 at a lobe's center, 0 at a pinch
        const weight = 1 - smoothstep(y, rimY, fadeTop);                          // 1 at/below the rim, 0 above fadeTop
        return lobeDepth * weight * (1 - lobe);
    };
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
    const { snowRows, latheSegments, snowCover, snowThickness } = TREE;

    // Dummy grid: a cylinder of radius 1, used only for its rows/columns of vertices and triangles.
    // Each vertex's y is -u, where u = 0 is the tip row and u = 1 is the edge row.
    // Points go from y = -1 UP to y = 0 so the lathe's faces point outward.
    const gridPoints = [];
    for (let i = snowRows; i >= 0; i--) {
        gridPoints.push(new THREE.Vector2(1, -i / snowRows));
    }
    const geo = new THREE.LatheGeometry(gridPoints, latheSegments);

    // TODO: move every vertex (u = -y, theta = atan2(z, x)) onto the tier surface
    const pos = geo.attributes.position; 
    for (let i =0; i < pos.count; i++) {
        const u = -1 * pos.getY(i);
        const theta = Math.atan2(pos.getZ(i), pos.getX(i));
        let f = u * snowCover;

        const {point, normal} = surfaceAt(f);
        let r = point.x + normal.x * snowThickness;
        let h = point.y + normal.y * snowThickness;
        pos.setXYZ(i, r * Math.cos(theta),h,r * Math.sin(theta));
    }

    geo.computeVertexNormals();

    // vertex colors: all white for now (snowMaterial multiplies its color by these)
    const colors = new Float32Array(pos.count * 3).fill(1); // r, g, b per vertex
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const snow = new THREE.Mesh(geo, snowMaterial);
    snow.castShadow = true;
    snow.receiveShadow = true;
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