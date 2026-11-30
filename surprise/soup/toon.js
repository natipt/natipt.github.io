import * as THREE from 'three';

// ---------------------------------------------------------------------------
// "Marker" toon shading
// ---------------------------------------------------------------------------
// MeshToonMaterial normally snaps lighting into gray steps. We swap in our own
// step function so each step is a *color* (shadows are blue-violet, not just darker),
// like shading drawn with a few markers instead of a smooth gradient.
//
// c = how much a surface faces the light, 0..1 (0.5 is the edge between lit and unlit).
// Below steps.x -> colors[0], then colors[1], colors[2], and above steps.z -> colors[3].
// The final color is (step color) x (light color) x (material color).

export function makeRamp(colors, steps) {
    return {
        uRamp: { value: colors.map(c => new THREE.Color(c)) },
        uSteps: { value: new THREE.Vector3(...steps) },
    };
}

// shared by every toon material, so changing it here (or at runtime) restyles everything at once
export const defaultRamp = makeRamp(
    ['#8a87d6', '#b4b9f0', '#e4e7fb', '#ffffff'], // light blue-violet -> periwinkle -> pale blue -> white (darken the first for stronger shadows)
    [0.45, 0.6, 0.78],                            // where each new color starts
);

const rampShader = /* glsl */`
uniform vec3 uRamp[ 4 ];
uniform vec3 uSteps;
vec3 getGradientIrradiance( vec3 normal, vec3 lightDirection ) {
    float c = dot( normal, lightDirection ) * 0.5 + 0.5;
    float aa = fwidth( c ); // soften each step edge by about a pixel so it isn't jagged
    vec3 col = uRamp[ 0 ];
    col = mix( col, uRamp[ 1 ], smoothstep( uSteps.x - aa, uSteps.x + aa, c ) );
    col = mix( col, uRamp[ 2 ], smoothstep( uSteps.y - aa, uSteps.y + aa, c ) );
    col = mix( col, uRamp[ 3 ], smoothstep( uSteps.z - aa, uSteps.z + aa, c ) );
    return col;
}
`;

// Use like a MeshToonMaterial: toonMaterial({ color: '#2f8f7a' }), toonMaterial({ map: tex }), ...
export function toonMaterial(opts = {}, ramp = defaultRamp) {
    const mat = new THREE.MeshToonMaterial(opts);
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.uRamp = ramp.uRamp;   // same objects, so edits to the ramp show up live
        shader.uniforms.uSteps = ramp.uSteps;
        shader.fragmentShader = shader.fragmentShader.replace('#include <gradientmap_pars_fragment>', rampShader);
    };
    mat.customProgramCacheKey = () => 'soupToonRamp';
    return mat;
}

// ---------------------------------------------------------------------------
// Outlines ("inverted hull")
// ---------------------------------------------------------------------------
// Each mesh gets a child that draws only its back faces, pushed outward on screen by a fixed
// number of pixels. Only the part sticking out past the silhouette is visible, so it reads as
// a drawn outline at any zoom, and it moves/rotates with the mesh because it's a child.

const outlineShared = {
    uWidth: { value: 3.0 },                     // CSS pixels (scaled by the pixel ratio in setOutlineResolution)
    uResolution: { value: new THREE.Vector2(1, 1) },
};
let outlineWidthCss = 3.0;

// call once at startup and on every resize
export function setOutlineResolution(renderer, widthCss = outlineWidthCss) {
    outlineWidthCss = widthCss;
    renderer.getDrawingBufferSize(outlineShared.uResolution.value);
    outlineShared.uWidth.value = widthCss * renderer.getPixelRatio();
}

const outlineVertex = /* glsl */`
uniform float uWidth;
uniform vec2 uResolution;
#include <fog_pars_vertex>
void main() {
    vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
    vec4 clip = projectionMatrix * mvPosition;

    // which way the surface faces, in screen pixels
    vec3 viewNormal = normalize( normalMatrix * normal );
    vec2 dir = ( projectionMatrix * vec4( viewNormal, 0.0 ) ).xy * uResolution;
    float len = length( dir );
    if ( len > 1e-6 ) dir /= len;

    // push it out by uWidth pixels (NDC spans 2 units across uResolution pixels; times w undoes the perspective divide)
    clip.xy += dir * uWidth * 2.0 / uResolution * clip.w;
    gl_Position = clip;
    #include <fog_vertex>
}
`;

const outlineFragment = /* glsl */`
uniform vec3 uColor;
#include <fog_pars_fragment>
void main() {
    gl_FragColor = vec4( uColor, 1.0 );
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
}
`;

const outlineMaterials = new Map(); // one material per color
function outlineMaterial(color) {
    const key = new THREE.Color(color).getHexString();
    if (!outlineMaterials.has(key)) {
        const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uColor: { value: new THREE.Color(color) } }]);
        uniforms.uWidth = outlineShared.uWidth;           // shared, so resizing updates every outline
        uniforms.uResolution = outlineShared.uResolution;
        outlineMaterials.set(key, new THREE.ShaderMaterial({
            uniforms, vertexShader: outlineVertex, fragmentShader: outlineFragment,
            side: THREE.BackSide, fog: true,
        }));
    }
    return outlineMaterials.get(key);
}

// Add outlines to every mesh inside `root`.
// color: a color, or a function (mesh) => color to pick per mesh.
export function addOutlines(root, color) {
    const meshes = [];
    root.traverse(o => { if (o.isMesh && !o.userData.isOutline) meshes.push(o); });
    for (const mesh of meshes) {
        const c = typeof color === 'function' ? color(mesh) : color;
        if (c == null) continue; // let the picker skip meshes
        const outline = new THREE.Mesh(mesh.geometry, outlineMaterial(c));
        outline.userData.isOutline = true;
        outline.castShadow = outline.receiveShadow = false;
        outline.raycast = () => {}; // invisible to clicks, so raycasts still hit the real mesh
        mesh.add(outline);
    }
}
