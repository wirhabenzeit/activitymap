import unittest

from build import selected_segments


def segment(i, **attrs):
    return {
        "properties": dict(id=i, **attrs),
        "geometry": {"type": "LineString", "coordinates": [[1, 2], [2, 3]]},
    }


def route(ids, **attrs):
    return {"properties": dict(segments=ids, **attrs)}


class SelectionTests(unittest.TestCase):
    def test_preserves_line_roles_once_and_ignores_orphans(self):
        features = [segment(1), segment(2, foot=1), segment(3, caution=1), segment(4)]
        rows = selected_segments(features, [route("1,2", publish=0), route("1,3")])
        self.assertEqual(
            [(i, kind) for i, _, kind in rows],
            [(1, "ski"), (2, "foot"), (3, "caution")],
        )

    def test_no_partial_withheld_or_non_ski_routes(self):
        for flag in [{"publish": 1}, {"publish": None}, {"ski": 0}, {"ski": None}]:
            self.assertEqual(
                list(
                    selected_segments([segment(1), segment(2, **flag)], [route("1,2")])
                ),
                [],
            )
            self.assertEqual(
                list(selected_segments([segment(1)], [route("1", **flag)])), []
            )

    def test_unknown_rules_or_invalid_references_stop_import(self):
        with self.assertRaises(ValueError):
            list(selected_segments([segment(1)], [route("1", target=1)]))
        with self.assertRaises(ValueError):
            list(selected_segments([segment(1), segment(1)], [route("1")]))
        with self.assertRaises(KeyError):
            list(selected_segments([segment(1)], [route("1,2")]))


if __name__ == "__main__":
    unittest.main()
