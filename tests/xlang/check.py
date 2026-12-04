import json
import os
import sys


def main() -> int:
    try:
        from ghost.seal import canonicalize, commitment_of
    except ImportError as exc:
        print(f"ghost.seal not available: {exc}", file=sys.stderr)
        return 2

    def problems(case: dict, plan: dict, salt: str) -> list[str]:
        try:
            if case["claimed"] is not None:
                try:
                    got = commitment_of(plan, salt)
                except ValueError:
                    return []
                return ["commitment equals claimed for invalid case"] if got == case["claimed"] else []
            found = []
            if canonicalize(plan) != case["canonical"]:
                found.append("canonical differs")
            if commitment_of(plan, salt) != case["commitment"]:
                found.append("commitment differs")
            return found
        except ValueError as exc:
            return [f"rejected: {exc}"]

    tamper = os.environ.get("XLANG_TAMPER") == "1"
    failed = False
    checked = 0
    for case in json.load(sys.stdin)["cases"]:
        plan = json.loads(case["planJson"])
        salt = case["salt"]
        if tamper:
            salt = ("1" if salt[0] == "0" else "0") + salt[1:]
        found = problems(case, plan, salt)
        for problem in found:
            print(f"mismatch {case['name']}: {problem}")
            failed = True
        if not found:
            print(f"pass {case['name']}")
        checked += 1
    print(f"checked: {checked}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
