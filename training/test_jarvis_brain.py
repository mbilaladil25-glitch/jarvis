"""Standard-library checks for the local JARVIS QLoRA trainer (no GPU needed)."""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import jarvis_brain as jb  # noqa: E402


def raw_entry(i, text, answer, rating=None, tools=None, tool=None, created="2026-12-01T00:00:00Z"):
    return {
        "id": i,
        "createdAt": created,
        "messages": [{"role": "user", "content": text}, {"role": "assistant", "content": answer}],
        "rating": rating,
        "tool": tool,
        "tools": tools or [],
    }


def metrics(loss=2.0, f1=0.4, style=1.0, n=2):
    return {
        "n": n,
        "loss": loss,
        "mean_token_f1": f1,
        "style_pass_rate": style,
        "style_passes": int(style * n),
        "items": [],
    }


class FakeTokenizer:
    chat_template = "fake"
    pad_token_id = 0
    eos_token_id = 1

    def __init__(self):
        self.vocab = {"<system>": 10, "<user>": 11, "<assistant>": 12, "</system>": 13, "</user>": 14, "</assistant>": 15}
        self.next = 20

    def apply_chat_template(self, messages, tokenize=False, add_generation_prompt=False):
        self.assert_false(tokenize)
        parts = [f"<{m['role']}>\n{m['content']}\n</{m['role']}>" for m in messages]
        if add_generation_prompt:
            parts.append("<assistant>")
        return "\n".join(parts)

    @staticmethod
    def assert_false(value):
        if value is not False:
            raise AssertionError("expected tokenize=False")

    def __call__(self, text, add_special_tokens=False):
        ids = []
        for token in text.split():
            if token not in self.vocab:
                self.vocab[token] = self.next
                self.next += 1
            ids.append(self.vocab[token])
        return {"input_ids": ids}


class FakeEngine:
    def __init__(self, outcome="pass", marker="v1", write_adapter=True):
        self.outcome = outcome
        self.marker = marker
        self.write_adapter = write_adapter
        self.train_examples = []
        self.test_examples = []
        self.closed = False

    def train(self, train_examples, candidate_dir):
        self.train_examples = train_examples
        candidate_dir = Path(candidate_dir)
        candidate_dir.mkdir(parents=True, exist_ok=True)
        if self.write_adapter:
            (candidate_dir / "adapter_config.json").write_text(json.dumps({"marker": self.marker}), encoding="utf-8")
            (candidate_dir / "adapter_model.safetensors").write_bytes(b"weights-" + self.marker.encode())
        return {"steps": 1, "examples_used": len(train_examples), "marker": self.marker}

    def evaluate(self, test_examples):
        self.test_examples = test_examples
        n = len(test_examples)
        if self.outcome == "pass":
            return {"baseline": metrics(2.0, 0.4, 1.0, n), "candidate": metrics(1.7, 0.45, 1.0, n)}
        return {"baseline": metrics(2.0, 0.4, 1.0, n), "candidate": metrics(2.1, 0.2, 0.2, n)}

    def close(self):
        self.closed = True


class CoreTests(unittest.TestCase):
    def test_scrub_and_reply_checks(self):
        clean, count = jb.scrub_text("key gsk_abcdefghijklmnop mail a@b.com; password is required")
        self.assertNotIn("gsk_", clean)
        self.assertNotIn("a@b.com", clean)
        self.assertIn("password is required", clean)
        self.assertEqual(count, 2)
        clean, count = jb.scrub_text("My password is hunter2; Authorization: Bearer abcdef123456")
        self.assertNotIn("hunter2", clean)
        self.assertNotIn("abcdef123456", clean)
        self.assertGreaterEqual(count, 2)

        self.assertTrue(jb.validate_reply("Certainly, sir. The reactor is stable.", 300)[0])
        self.assertFalse(jb.validate_reply("", 300)[0])
        self.assertFalse(jb.validate_reply("I am ChatGPT, how can I help?", 300)[0])
        self.assertFalse(jb.validate_reply("As an AI, I cannot help.", 300)[0])
        self.assertIn("assistant_filler", jb.validate_reply("Done. Please let me know if you need more.", 300)[1])
        self.assertTrue(jb.validate_reply("I am JARVIS, an AI console, sir.", 300)[0])

    def test_gate(self):
        gate = jb.GateSettings()
        ok = jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(1.8, 0.4)}, gate)
        self.assertTrue(ok["passed"], ok["failures"])
        self.assertFalse(jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(2.0, 0.4)}, gate)["passed"])
        self.assertFalse(jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(1.5, 0.4, 0.4)}, gate)["passed"])
        self.assertFalse(jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(1.5, 0.1)}, gate)["passed"])
        self.assertFalse(jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(float("nan"), 0.4)}, gate)["passed"])
        # Thresholds cannot be relaxed enough to switch checks off.
        for weak in (
            jb.GateSettings(min_loss_gain=0.0),
            jb.GateSettings(min_loss_gain=0.0001),
            jb.GateSettings(min_pass_rate=0.49),
            jb.GateSettings(max_f1_drop=0.5),
        ):
            decision = jb.gate_decision({"baseline": metrics(2.0, 0.4), "candidate": metrics(1.99, 0.4)}, weak)
            self.assertFalse(decision["passed"])
            self.assertTrue(any("gate configuration" in item for item in decision["failures"]), decision["failures"])

    def test_encode_example(self):
        tokenizer = FakeTokenizer()
        messages = [
            {"role": "system", "content": "sys"},
            {"role": "user", "content": "hello there"},
            {"role": "assistant", "content": "Good evening sir reply"},
        ]
        encoded = jb.encode_example(tokenizer, messages, 1024)
        self.assertIsNotNone(encoded)
        labels = encoded["labels"]
        first = next(i for i, value in enumerate(labels) if value != -100)
        self.assertTrue(all(value == -100 for value in labels[:first]))
        self.assertTrue(all(value != -100 for value in labels[first:]))
        self.assertEqual(encoded["input_ids"][first], labels[first])
        short = jb.encode_example(tokenizer, messages, 6)
        self.assertLessEqual(len(short["input_ids"]), 6)
        self.assertEqual(len(short["input_ids"]), len(short["labels"]))
        self.assertTrue(any(value != -100 for value in short["labels"]))
        prompt = jb.encode_generation_prompt(tokenizer, messages[:-1], 1024)
        self.assertEqual(prompt[-1], tokenizer.vocab["<assistant>"])


class DatasetTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def build(self, rows, name="ds", **kwargs):
        export = self.root / f"{name}.jsonl"
        export.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        settings = jb.BuildSettings(min_train=4, min_test=2, **kwargs)
        return jb.build_dataset([export], self.root / name, settings, "base/model"), export

    def test_prompt_groups_never_cross_split(self):
        rows = []
        idx = 1
        # Four distinct questions, each with two different replies.
        for q in range(1, 5):
            for variant in range(1, 3):
                rows.append(raw_entry(idx, f"What is the status of the reactor {q}?", f"Reactor {q} answer {variant}, sir."))
                idx += 1
        bundle, _ = self.build(rows, "variants")
        self.assertTrue(bundle.train and bundle.test)
        train_keys = {ex["promptKey"] for ex in bundle.train}
        test_keys = {ex["promptKey"] for ex in bundle.test}
        self.assertFalse(train_keys & test_keys)
        self.assertEqual(len(bundle.train) + len(bundle.test), 8)
        self.assertGreaterEqual(len(bundle.test), 2)
        # A grouped prompt's two variants stay together.
        for key in train_keys | test_keys:
            side = [ex for ex in bundle.train + bundle.test if ex["promptKey"] == key]
            self.assertEqual(len({ex["id"] in {t["id"] for t in bundle.test} for ex in side}), 1)

    def test_tool_group_is_in_test_and_cleaning_works(self):
        rows = [raw_entry(i, f"Question {i} about systems?", f"Answer {i}, sir.", rating=1 if i == 1 else None) for i in range(1, 7)]
        rows.append(raw_entry(7, "Weather in Paris?", "It is 12 C in Paris, sir.", tool="weather", tools=[{"tool": "weather", "ok": True, "result": "Paris 12 C"}]))
        rows.append(raw_entry(8, "Duplicate of question 1?", "Answer 1, sir.", rating=None))
        # Make row 8 an actual duplicate of row 1.
        rows[-1]["messages"] = rows[0]["messages"]
        rows.append(raw_entry(9, "Rejected?", "Bad reply, sir.", rating=-1))
        rows.append(raw_entry(10, "Failed tool?", "It failed, sir.", tool="weather", tools=[{"tool": "weather", "ok": False, "result": "err"}]))
        rows.append({"id": 11, "messages": [{"role": "user", "content": "No reply"}]})
        rows.append(raw_entry(12, "Secret?", "Email alice@example.com with gsk_abcdefghijklmnop.", rating=None))
        bundle, _ = self.build(rows, "mixed")
        manifest = bundle.manifest
        self.assertEqual(manifest["rejected"].get("negative_rating"), 1)
        self.assertEqual(manifest["rejected"].get("tool_failed"), 1)
        self.assertEqual(manifest["rejected"].get("no_final_assistant"), 1)
        self.assertEqual(manifest["duplicates_dropped"], 1)
        self.assertEqual(manifest["test_tool_examples"], 1)
        self.assertTrue(any(ex.get("tool") == "weather" for ex in bundle.test))
        joined = json.dumps([ex["messages"] for ex in bundle.train + bundle.test])
        self.assertNotIn("alice@example.com", joined)
        self.assertNotIn("gsk_abcdefghijklmnop", joined)
        tool_example = next(ex for ex in bundle.test if ex.get("tool") == "weather")
        self.assertIn("TOOL: weather", tool_example["messages"][0]["content"])
        self.assertIn("Paris 12 C", tool_example["messages"][0]["content"])
        self.assertTrue(all("You are JARVIS" in ex["messages"][0]["content"] for ex in bundle.train + bundle.test))

    def test_repeated_one_prompt_cannot_make_test_set(self):
        rows = [raw_entry(i, "Same question every time?", f"Different reply {i}, sir.") for i in range(1, 8)]
        export = self.root / "same.jsonl"
        export.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        with self.assertRaises(jb.DataError) as ctx:
            jb.build_dataset([export], self.root / "same", jb.BuildSettings(min_train=4, min_test=2), "base/model")
        self.assertIn("prompt", str(ctx.exception).lower())

    def test_less_than_min_train_plus_min_test_fails(self):
        rows = [raw_entry(i, f"Unique question {i}?", f"Answer {i}, sir.") for i in range(1, 6)]
        export = self.root / "five.jsonl"
        export.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        with self.assertRaises(jb.DataError) as ctx:
            jb.build_dataset([export], self.root / "five", jb.BuildSettings(min_train=4, min_test=2), "base/model")
        self.assertIn("at least 6", str(ctx.exception))

    def test_json_wrapper_and_malformed_line(self):
        rows = [raw_entry(i, f"Question {i}?", f"Answer {i}, sir.") for i in range(1, 7)]
        path = self.root / "wrapped.json"
        path.write_text(json.dumps({"ok": True, "entries": rows}), encoding="utf-8")
        bundle = jb.build_dataset([path], self.root / "wrapped", jb.BuildSettings(min_train=4, min_test=2), "base/model")
        self.assertEqual(len(bundle.train) + len(bundle.test), 6)
        jsonl = self.root / "badline.jsonl"
        jsonl.write_text(json.dumps(rows[0]) + "\nnot-json\n" + "\n".join(json.dumps(r) for r in rows[1:]) + "\n", encoding="utf-8")
        bundle = jb.build_dataset([jsonl], self.root / "badline", jb.BuildSettings(min_train=4, min_test=2), "base/model")
        self.assertEqual(bundle.manifest["bad_lines_skipped"], 1)


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.export = self.root / "export.jsonl"
        rows = [raw_entry(i, f"Prompt {i}: explain module {i}.", f"Module {i} is stable, sir.", rating=1) for i in range(1, 9)]
        self.export.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        self.stdout = contextlib.redirect_stdout(io.StringIO())
        self.stderr = contextlib.redirect_stderr(io.StringIO())
        self.stdout.__enter__()
        self.stderr.__enter__()

    def tearDown(self):
        self.stdout.__exit__(None, None, None)
        self.stderr.__exit__(None, None, None)
        self.tmp.cleanup()

    def run_cli(self, run_dir, active_dir, engine, extra=()):
        argv = [
            "--export", str(self.export), "--run-dir", str(run_dir),
            "--active-dir", str(active_dir), "--min-train", "4", "--min-test", "2", *extra,
        ]
        return jb.main(argv, engine_factory=lambda settings: engine)

    def test_pass_promote_backup_and_fail_do_not_touch_active(self):
        active = self.root / "adapters/active"
        previous = self.root / "adapters/active-previous"
        engine1 = FakeEngine("pass", "v1")
        self.assertEqual(self.run_cli(self.root / "run1", active, engine1), 0)
        self.assertTrue(engine1.closed)
        self.assertEqual(json.loads((active / "adapter_config.json").read_text())["marker"], "v1")
        manifest = json.loads((active / "jarvis_adapter.json").read_text())
        self.assertEqual(manifest["kind"], "jarvis-qlora-adapter")
        self.assertTrue(manifest["evaluation"]["passed"])
        self.assertEqual(len(manifest["adapter_sha256"]), 64)
        self.assertFalse({e["promptKey"] for e in engine1.train_examples} & {e["promptKey"] for e in engine1.test_examples})

        engine2 = FakeEngine("pass", "v2")
        self.assertEqual(self.run_cli(self.root / "run2", active, engine2), 0)
        self.assertEqual(json.loads((active / "adapter_config.json").read_text())["marker"], "v2")
        self.assertEqual(json.loads((previous / "adapter_config.json").read_text())["marker"], "v1")

        engine3 = FakeEngine("fail", "v3")
        self.assertEqual(self.run_cli(self.root / "run3", active, engine3), 2)
        self.assertEqual(json.loads((active / "adapter_config.json").read_text())["marker"], "v2")
        self.assertEqual(json.loads((previous / "adapter_config.json").read_text())["marker"], "v1")
        self.assertTrue((self.root / "run3/candidate/adapter_config.json").exists())
        result = json.loads((self.root / "run3/result.json").read_text())
        self.assertFalse(result["promotion"]["promoted"])
        self.assertFalse(result["evaluation"]["gate"]["passed"])

    def test_failed_gate_without_active_creates_nothing(self):
        active = self.root / "fresh/active"
        self.assertEqual(self.run_cli(self.root / "run-fail", active, FakeEngine("fail", "v4")), 2)
        self.assertFalse(active.exists())

    def test_invalid_candidate_is_not_promoted(self):
        active = self.root / "bad/active"
        code = self.run_cli(self.root / "run-bad", active, FakeEngine("pass", "v5", write_adapter=False))
        self.assertEqual(code, 1)
        self.assertFalse(active.exists())

    def test_prepare_only_and_unsafe_thresholds(self):
        active = self.root / "prep/active"
        run_dir = self.root / "prep-run"
        self.assertEqual(self.run_cli(run_dir, active, FakeEngine("pass", "x"), ("--prepare-only",)), 0)
        self.assertFalse((run_dir / "candidate").exists())
        self.assertFalse(active.exists())
        self.assertTrue(json.loads((run_dir / "result.json").read_text())["prepared_only"])
        for flag, value in (("--min-loss-gain", "0"), ("--min-pass-rate", "0"), ("--max-f1-drop", "1")):
            code = self.run_cli(self.root / f"bad-{flag[2:]}", active, FakeEngine("pass", "x"), ("--prepare-only", flag, value))
            self.assertEqual(code, 1, flag)


if __name__ == "__main__":
    unittest.main()
