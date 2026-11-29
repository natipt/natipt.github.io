import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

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
controls.maxPolarAngle = Math.PI * 0.48; // never dip below ground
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

    const mat = new THREE.MeshPhysicalMaterial({
        vertexColors: true,
        color: '#ffffff', 
        roughness: 0.92, 
        metalness: 0.0,
        sheen: 1, sheenColor: '#bcd3ff', sheenRoughness: 0.6,
    });
    // TODO: ADD GLITTER !!
    // TODO: maybe even add sled tracks??
    const ground = new THREE.Mesh(geo, mat);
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
const groundY = groundHeight(0, 0); // everything about the tree sits relative to the ground

const TREE = {
    trunkHeight: 0.9,
    trunkSink: 0.05,     // how far the trunk sinks into the snow, so there's never a gap
    trunkVisible: 0.75,  // ground -> bottom of the lowest tier

    // each tier is a cone; bottom is measured from the bottom of the lowest tier
    tiers: [
        { bottom: 0.00, height: 1.7, radius: 1.30 },
        { bottom: 0.88, height: 1.38, radius: 1.025 },
        { bottom: 1.7, height: 0.97, radius: 0.7 },
    ],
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
})

function createFoliageTier({ bottom, height, radius }, seed) {
    const geo = new THREE.ConeGeometry(radius, height, 40, 6);
    geo.translate(0, height / 2, 0); // move the origin from the cone's middle to its base

    const mesh = new THREE.Mesh(geo, foliageMaterial);
    mesh.position.y = TREE.foliageBottom + bottom;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.seed = seed; // for per-tier variation later (scallops, snow drips)
    return mesh;
}

const foliage = new THREE.Group();
foliage.name = 'foliage';
TREE.tiers.forEach((tier, i) => foliage.add(createFoliageTier(tier, i * 1.7)));
scene.add(foliage);