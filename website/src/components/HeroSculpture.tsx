import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { MOTION_OK } from '../lib/gsap';

/**
 * Procedural studio softbox environment so dark brushed obsidian-titanium catches
 * crisp warm signal-orange (#FF4D00) and white specular rim highlights on every bevel.
 */
function buildStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x090a0d);

  const panels: Array<{ pos: [number, number, number]; rot: [number, number, number]; size: [number, number]; color: number; intensity: number }> = [
    { pos: [-7, 4, 5], rot: [0, Math.PI / 3, 0], size: [8, 12], color: 0xff4d00, intensity: 9 },
    { pos: [7, -2, 6], rot: [0, -Math.PI / 3, 0], size: [9, 10], color: 0xff6b1a, intensity: 7.5 },
    { pos: [0, 9, 2], rot: [Math.PI / 2, 0, 0], size: [12, 4], color: 0xffffff, intensity: 3.5 },
    { pos: [0, -7, 4], rot: [-Math.PI / 3, 0, 0], size: [14, 6], color: 0xff4d00, intensity: 6 },
    { pos: [0, 1, -8], rot: [0, 0, 0], size: [14, 10], color: 0xd93800, intensity: 4 },
  ];

  for (const p of panels) {
    const geom = new THREE.PlaneGeometry(p.size[0], p.size[1]);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(p.color).multiplyScalar(p.intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(...p.pos);
    mesh.rotation.set(...p.rot);
    envScene.add(mesh);
  }

  const rt = pmrem.fromScene(envScene, 0.035);
  pmrem.dispose();
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      if (obj.material instanceof THREE.Material) obj.material.dispose();
    }
  });
  return rt.texture;
}

/** Creates a thick, chamfered 3D bar shape with smooth rounded corners for crisp metallic rim highlights. */
function createBeveledBar(width: number, height: number, depth: number): THREE.ExtrudeGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(hw, hh) * 0.28;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.11,
    bevelSegments: 5,
    curveSegments: 12,
  });
  geom.center();
  return geom;
}

export function HeroSculpture() {
  const mountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.setClearColor(0x000000, 0);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const envTex = buildStudioEnvironment(renderer);
    scene.environment = envTex;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0.25, 7.6);

    // Sculpted obsidian-titanium 3D monolith (massive beveled 6-ray architectural emblem)
    const group = new THREE.Group();
    const metalMat = new THREE.MeshPhysicalMaterial({
      color: 0x111318,
      metalness: 0.94,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.45,
    });

    const coreAccentMat = new THREE.MeshPhysicalMaterial({
      color: 0xff4d00,
      emissive: 0x8a2200,
      emissiveIntensity: 0.55,
      metalness: 0.55,
      roughness: 0.24,
      clearcoat: 1.0,
      envMapIntensity: 1.2,
    });

    const geometries: THREE.BufferGeometry[] = [];
    const angles = [0, Math.PI / 3, (2 * Math.PI) / 3];
    const barGeom = createBeveledBar(0.96, 4.35, 1.05);
    geometries.push(barGeom);

    for (const angle of angles) {
      const bar = new THREE.Mesh(barGeom, metalMat);
      bar.rotation.z = angle;
      group.add(bar);
    }

    // Precision chamfered signal-orange core ring nestled in the center
    const ringGeom = new THREE.TorusGeometry(0.68, 0.12, 24, 64);
    geometries.push(ringGeom);
    const ring = new THREE.Mesh(ringGeom, coreAccentMat);
    ring.position.z = 0.62;
    group.add(ring);

    group.position.set(0, -0.35, 0);
    group.rotation.set(0.24, -0.32, 0.08);
    scene.add(group);

    // Dramatic warm signal-orange + crisp white rim lights
    const keyOrange = new THREE.DirectionalLight(0xff5500, 4.5);
    keyOrange.position.set(-5, 3, 4);
    scene.add(keyOrange);

    const rimAmber = new THREE.PointLight(0xff7722, 32, 18, 1.6);
    rimAmber.position.set(4.5, -1.5, 4.5);
    scene.add(rimAmber);

    const topWhite = new THREE.DirectionalLight(0xf4f5f7, 1.6);
    topWhite.position.set(1, 7, 3);
    scene.add(topWhite);

    const resize = () => {
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 420;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
    };
    resize();

    const ro = new ResizeObserver(resize);
    ro.observe(container);

    const reduceMotion = !window.matchMedia(MOTION_OK).matches;
    let targetRotX = 0.24;
    let targetRotY = -0.32;

    const onPointerMove = (e: PointerEvent) => {
      if (reduceMotion) return;
      const nx = e.clientX / window.innerWidth - 0.5;
      const ny = e.clientY / window.innerHeight - 0.5;
      targetRotY = -0.32 + nx * 0.48;
      targetRotX = 0.24 + ny * 0.34;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    let rafId = 0;
    const clock = new THREE.Clock();

    const renderFrame = () => {
      const t = clock.getElapsedTime();
      if (!reduceMotion) {
        group.rotation.y += (targetRotY + Math.sin(t * 0.45) * 0.14 - group.rotation.y) * 0.05;
        group.rotation.x += (targetRotX + Math.cos(t * 0.35) * 0.08 - group.rotation.x) * 0.05;
        group.position.y = -0.35 + Math.sin(t * 0.8) * 0.08;
      }
      renderer.render(scene, camera);
      if (!reduceMotion) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMove);
      ro.disconnect();
      for (const g of geometries) g.dispose();
      metalMat.dispose();
      coreAccentMat.dispose();
      envTex.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  return (
    <div
      ref={mountRef}
      aria-hidden="true"
      className="pointer-events-none h-full w-full"
    />
  );
}
