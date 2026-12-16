# SOLANO HEAT

An original open-world crime and driving game set in **Port Solano**, a fictional sun-soaked coastal city. It runs entirely in the browser: no install, no build step, no downloads. Everything (the city, cars, people, textures and music) is generated in code with [three.js](https://threejs.org).

## Play it

### On GitHub Pages (easiest)
1. Push this repo to GitHub.
2. Go to **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Pick your branch (e.g. `main`) and the **/ (root)** folder, then click **Save**.
5. After a minute your game is live at `https://<your-username>.github.io/<repo-name>/`.

### Locally
Browsers block ES modules from `file://`, so serve the folder with any static server:

```bash
python3 -m http.server 8000
# then open http://localhost:8000
```

## Features

- **A full city to explore**: 100 city blocks across seven districts (Downtown towers, Old Town art-deco, Coral Sands beachfront hotels, Palmetto Heights and Vista Verde suburbs, Dockside warehouses and Mangrove Park), plus a beach, a pier with a Ferris wheel, a lighthouse and boats.
- **Day/night cycle**: a 24-minute day with physically based sky, sunrise over the ocean and sunset behind the skyline. At night windows, street lights and neon signs light up with bloom.
- **Dynamic weather**: clear, cloudy and rain, with wet reflective roads, lightning and thunder.
- **Driving**: 7 car types with arcade physics, handbrake drifts, damage, smoke, fire and explosions, headlights, stunt ramps with cash bonuses, and police sirens you can switch on.
- **Living streets**: AI traffic that follows lanes and obeys traffic lights, and pedestrians that walk sidewalks, cross at crosswalks, panic, flee and sometimes fight back.
- **Combat**: fists, pistol, SMG, shotgun, carbine rifle and grenades, plus aiming, headshots, drive-bys and carjacking.
- **Wanted system**: 5 stars. Police dispatch cars, cops on foot shoot or try to arrest you, and a helicopter with a searchlight joins at 3+ stars. Break line of sight to escape the search zone, or get a respray at **Fresh Coat**.
- **Story missions**: five missions starring Dani Cruz and the people of Port Solano: a car delivery, a timed package hunt, a gang shootout, a street race and a heist.
- **Radio**: three stations of *procedurally composed* music (synthwave, urbano latino, lo-fi), generated live so no two songs are the same.
- **HUD**: rotating radar minimap with GPS routing, full-screen map with click-to-set waypoints, district names, speedometer and car damage.
- **Shops & places**: Iron Pelican Arms gun shop, Fresh Coat spray shop, your safehouse (save, and sleep to skip time), the hospital and the police station.
- **Saves** to your browser (localStorage). Settings include graphics quality, mouse sensitivity, invert Y and volume.

## Controls

| On foot | |
|---|---|
| W A S D | Move |
| Mouse | Look |
| Shift / Space | Sprint / Jump |
| Right mouse / Left mouse | Aim / Shoot or punch |
| 1–5, mouse wheel | Switch weapon |
| R / G | Reload / Throw grenade |
| F | Enter or carjack a vehicle |
| E | Use (shops, safehouse) |

| Driving | |
|---|---|
| W / S | Gas / Brake and reverse |
| A D | Steer |
| Space | Handbrake |
| H / Q / E | Horn / Next radio station / Siren (police cars) |
| Right + Left mouse | Drive-by |
| F | Exit (bail out at speed) |

| General | |
|---|---|
| M | Map (click to set a waypoint) |
| V | Camera distance |
| Esc / P | Pause |

## Tips
- Start by walking into the yellow **M** marker on the radar to begin the story.
- Low on cash? Pedestrians sometimes drop money, and stunt jumps pay out.
- Graphics quality can be changed in Settings. Use **Low** on laptops with integrated graphics. You can also add `?q=low` to the URL.

## Project layout

```
index.html        page, HUD markup, import map
style.css         menus and HUD styling
src/main.js       boot, game loop, menus, shops, save/load
src/world.js      procedural city, beach, pier, props, traffic lights
src/environment.js sky, sun/moon, clouds, weather
src/vehicle.js    car models + driving physics
src/traffic.js    road graph, AI drivers, traffic spawner
src/peds.js       pedestrians, cops on foot, gangs
src/player.js     player controller
src/camera.js     third-person camera
src/combat.js     weapons, hit detection, explosions, pickups
src/police.js     wanted level, police dispatch, helicopter
src/missions.js   story missions
src/hud.js        radar, map, HUD
src/audio.js      synthesized sound and procedural radio
vendor/three/     three.js r170 (MIT), bundled so no CDN is needed
```

All names, characters, places and brands in the game are fictional.
