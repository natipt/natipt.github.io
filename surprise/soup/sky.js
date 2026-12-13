import * as THREE from 'three';

// Night sky: a big sphere around the camera with a banded purple-blue gradient,
// twinkling stars, and a moon with stepped halo rings.
// Call sky.update(camera, t) every frame (keeps it centered on the camera and twinkles the stars).

export const SKY = {
    top: '#0b0f2e',      // straight up
    mid: '#2a2466',      // indigo
    low: '#4b2a7b',      // purple
    horizon: '#8a3f8f',  // magenta glow at the horizon (also the fog color)
    bands: 0,           // 0 = smooth gradient, otherwise this many flat color bands
    starDensity: 0.04,   // fraction of sky cells that get a star overhead (fewer toward the horizon)
    moonDirection: new THREE.Vector3(-0.84, 0.16, -0.51), // up and to the left of the starting view
    moonColor: '#fff4d6',
    moonSize: 0.035,     // radius, in radians
};

const vertexShader = /* glsl */`
varying vec3 vDir;
void main() {
    vDir = position; // sphere is centered on the camera, so this is the view direction
    gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const fragmentShader = /* glsl */`
uniform vec3 uTop, uMid, uLow, uHorizon, uMoonColor, uMoonDir;
uniform float uBands, uTime, uStarDensity, uMoonSize;
varying vec3 vDir;

float hash13( vec3 p ) {
    p = fract( p * 0.1031 );
    p += dot( p, p.zyx + 31.32 );
    return fract( ( p.x + p.y ) * p.z );
}
vec3 hash33( vec3 p ) {
    p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
    p += dot( p, p.yxz + 33.33 );
    return fract( ( p.xxy + p.yxx ) * p.zyx );
}

void main() {
    vec3 d = normalize( vDir );
    float e = d.y; // elevation: 0 at the horizon, 1 straight up

    // gradient: spread evenly from the horizon up to ~53° (e = 0.8), then the top color.
    // straight-line blends over equal thirds, so each pair of colors gets the same share of sky
    float t = pow( clamp( e / 0.8, 0.0, 1.0 ), 1.0 );
    if ( uBands > 0.0 ) t = floor( t * uBands ) / uBands;
    vec3 col = mix( uHorizon, uLow, clamp( ( t - 0.0 ) / 0.33, 0.0, 1.0 ) );
    col = mix( col, uMid, clamp( ( t - 0.33 ) / 0.33, 0.0, 1.0 ) );
    col = mix( col, uTop, clamp( ( t - 0.66 ) / 0.34, 0.0, 1.0 ) );

    // stars: split the sky into little 3D cells; a few cells get a star at a random spot
    vec3 p = d * 90.0;
    vec3 cell = floor( p );
    float h = hash13( cell );
    if ( h < uStarDensity * mix( 0.15, 1.0, smoothstep( 0.0, 0.8, e ) ) ) { // full density overhead, 15% at the horizon
        vec3 offset = ( hash33( cell ) - 0.5 ) * 0.6;
        float dist = length( fract( p ) - 0.5 - offset );
        float size = mix( 0.08, 0.2, hash13( cell + 7.0 ) );
        float star = smoothstep( size, size * 0.3, dist );
        float twinkle = 0.65 + 0.35 * sin( uTime * ( 1.0 + h * 200.0 ) + h * 900.0 );
        star *= twinkle * smoothstep( 0.02, 0.2, e ); // fade out toward the horizon
        col = mix( col, vec3( 1.0, 0.97, 0.9 ), star );
    }

    // moon: a disc plus two stepped halo rings (flat, like they're drawn)
    float ang = acos( clamp( dot( d, normalize( uMoonDir ) ), -1.0, 1.0 ) );
    float aa = fwidth( ang );
    float halo = 0.18 * ( 1.0 - smoothstep( uMoonSize * 2.2 - aa, uMoonSize * 2.2 + aa, ang ) )
               + 0.10 * ( 1.0 - smoothstep( uMoonSize * 3.6 - aa, uMoonSize * 3.6 + aa, ang ) );
    col = mix( col, uMoonColor, halo );
    float disc = 1.0 - smoothstep( uMoonSize - aa, uMoonSize + aa, ang );
    col = mix( col, uMoonColor, disc );

    gl_FragColor = vec4( col, 1.0 );
    #include <colorspace_fragment>
    gl_FragColor.rgb += ( hash13( gl_FragCoord.xyz ) - 0.5 ) / 255.0; // dither: breaks up faint 8-bit steps in the dark blues
}
`;

export function createSky(opts = SKY) {
    const material = new THREE.ShaderMaterial({
        uniforms: {
            uTop: { value: new THREE.Color(opts.top) },
            uMid: { value: new THREE.Color(opts.mid) },
            uLow: { value: new THREE.Color(opts.low) },
            uHorizon: { value: new THREE.Color(opts.horizon) },
            uBands: { value: opts.bands },
            uTime: { value: 0 },
            uStarDensity: { value: opts.starDensity },
            uMoonDir: { value: opts.moonDirection.clone().normalize() },
            uMoonColor: { value: new THREE.Color(opts.moonColor) },
            uMoonSize: { value: opts.moonSize },
        },
        vertexShader, fragmentShader,
        side: THREE.BackSide,  // we're inside the sphere
        depthWrite: false,
        fog: false,
        toneMapped: false,     // keep the sky colors exactly as written
    });

    const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 24), material); // radius must stay under the camera's far plane
    sky.renderOrder = -1;          // draw first, behind everything
    sky.frustumCulled = false;
    sky.raycast = () => {};        // never block clicks
    sky.update = (camera, t) => {
        sky.position.copy(camera.position);
        material.uniforms.uTime.value = t;
    };
    return sky;
}
