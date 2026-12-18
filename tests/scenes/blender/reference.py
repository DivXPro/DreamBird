"""Build and evaluate the T2 scene in a fresh Blender process."""

import json
import math
import sys

import bpy

spec = json.loads(sys.argv[sys.argv.index("--") + 1])
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.fps = spec["fps"]


def add(name, data=None):
    obj = bpy.data.objects.new(name, data)
    scene.collection.objects.link(obj)
    return obj


def place(obj, parent, transform):
    obj.parent = parent
    # Three.js intrinsic XYZ uses Blender's reversed Euler order.
    obj.rotation_mode = "ZYX"
    obj.rotation_euler = transform["rotation"]
    obj.scale = transform["scale"]
    obj.location = transform["position"]


def columns(matrix):
    return [v for column in matrix.col for v in column]


# Convert the entire authored Y-up set to Blender Z-up. TRACK_TO then
# uses Blender's native world up. Cameras in both systems look down -Z.
stage = add("Stage")
stage.rotation_euler.x = math.pi / 2
rig = add("Rig")
place(rig, stage, spec["rig"])
bpy.ops.mesh.primitive_cube_add(size=1)
cube = bpy.context.object
place(cube, rig, spec["box"])

keys = spec["keys"]
for key in keys:
    cube.location = key["position"]
    cube.keyframe_insert(data_path="location", frame=key["frame"])

# Free X handles, linear motion along Y and a step along Z.
action = cube.animation_data.action
curves = (
    action.fcurves
    if hasattr(action, "fcurves")
    else action.layers[0].strips[0].channelbag(cube.animation_data.action_slot).fcurves
)
for curve in curves:
    points = curve.keyframe_points
    for i, key in enumerate(keys[:-1]):
        left, right = points[i], points[i + 1]
        left.interpolation = ("BEZIER", "LINEAR", "CONSTANT")[curve.array_index]
        if curve.array_index == 0:
            a, b, c, d = key["handles"]
            dt = right.co.x - left.co.x
            left.handle_right_type = right.handle_left_type = "FREE"
            left.handle_right = (left.co.x + a * dt, left.co.y + b)
            right.handle_left = (left.co.x + c * dt, right.co.y + d)
    curve.update()

lens = bpy.data.cameras.new("Lens")
camera = add("Camera", lens)
camera.parent = stage
camera.location = spec["eye"]
track = camera.constraints.new("TRACK_TO")
track.target = cube
track.track_axis = "TRACK_NEGATIVE_Z"
track.up_axis = "UP_Y"

frames = []
for f in spec["frames"]:
    scene.frame_set(math.floor(f), subframe=f % 1)
    graph = bpy.context.evaluated_depsgraph_get()
    model = cube.evaluated_get(graph)
    to_stage = stage.matrix_world.inverted()
    world = to_stage @ model.matrix_world
    frames.append({
        "position": list(model.location),
        "world": columns(world),
        "corners": [list(world @ v.co) for v in model.data.vertices],
        "camera": columns(to_stage @ camera.evaluated_get(graph).matrix_world),
    })

projections = []
for shot in spec["shots"]:
    lens.sensor_fit = shot["sensorFit"]
    lens.lens = shot["focalLength"]
    lens.sensor_width = shot["sensorWidth"]
    lens.sensor_height = shot["sensorHeight"]
    lens.clip_start = shot["near"]
    lens.clip_end = shot["far"]
    graph = bpy.context.evaluated_depsgraph_get()
    matrix = camera.evaluated_get(graph).calc_matrix_camera(
        graph, x=shot["width"], y=shot["height"]
    )
    projections.append(columns(matrix))

print("T2=" + json.dumps({"frames": frames, "projections": projections}, allow_nan=False))
