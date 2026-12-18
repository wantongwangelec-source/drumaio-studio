"""Top-level entrypoint for PyInstaller — keeps drummer_adt importable as a package."""
from drummer_adt.__main__ import main
import sys

if __name__ == "__main__":
    sys.exit(main())
