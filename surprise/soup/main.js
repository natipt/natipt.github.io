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

function groundHeight(x,z) {
    const r = Math.hypot(x, z);

    let h = 1.0; //TODO: simplex noise
    return h;
}

function CreateGround() {
    const size = 60, segments = 180;
    const geo = new THREE.PlaneGeometry(size, size, segments, segments);

    const mat = new THREE.MeshStandardMaterial({
        color: '#eef3ff', 
        roughenss: 0.92, 
        metalness: 0.0,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    ground.name = 'ground';
    return ground;
}

scene.add(CreateGround());