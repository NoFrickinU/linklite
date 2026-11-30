# LinkLite

A companion app for Link ECUs and PCLink that runs as a launcher tab. It never writes to the ECU: you make changes in PCLink and store them with F4.

- **Logic Lab**: 12 puzzle levels where you wire logic gates to turn on an LED, plus a sandbox. Each solved circuit is turned into the exact PCLink General Purpose Output settings, adding Virtual Auxes where they're needed.
- **Live**: reads the PCLink "Generic Dash" CAN stream through a USB-CAN adapter (python-can), or runs a built-in simulator.
- **Log Doctor**: load a CSV from Logging › Export to get a health grade, findings, and a fuel correction map.
- **Table Helper**: paste a table copied from PCLink, view it as a heatmap, scale or smooth it, apply Log Doctor fixes, then copy it back.
- **Tune** (new): projects are real PCLink tune files (.pclx G4X / .pcl5 G5). Start from one of PCLink's sample maps or your own basemap, then browse and edit every setting and table in PCLink's own menu layout. Logic Lab circuits are written in as real GP Outputs, and Log Doctor fixes go straight into Fuel Table 1. Edits go to `<name>.ai.pclx` and the original is never touched. Password-protected tunes are refused. Ignition and boost changes stay locked until the Safety steps they depend on pass. Uses `core/pclink_lib.py` from open-source-link-g5 (MIT), which reads keys, names and limits from your PCLink install.
- **Projects**: one per car. Starter Fuel and Lambda tables, plus tables you export from PCLink (.lte) into the project inbox. Every save writes .lte files to `PCLink\Calibrations\LinkLite - <project>` (where PCLink's table Import opens), adds a LinkLite page to a layout in PCLink's Layouts folder, and makes a setup sheet for output settings. PCLink basemaps are encrypted, so settings are entered from the setup sheet.
- **Safety unlocks**: 8 steps proven by logs and hands-on checks. Ignition and boost tables aren't sent to PCLink until the steps they depend on pass.
- **Fault Finder**: 8 simulator cases with hidden faults to diagnose.
- **Dyno**: tune fuel, timing and boost on a simulated engine across 4 stages that unlock as you go. These numbers are for the game only.
- **Coach**: a local Ollama AI that answers from PCLink's own help file. Build the help index in ⚙️ first.

Run standalone: `pip install -r requirements.txt`, then `python app.py` and open http://127.0.0.1:5057
In the launcher: Manage apps › + Add project folder › pick this folder.
