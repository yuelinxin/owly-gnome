UUID = owly@yuelinxin.github.io
BUNDLE = $(UUID).shell-extension.zip

.PHONY: pack install
pack:
	gnome-extensions pack --force --extra-source=transfer.py --extra-source=owly_output.py --extra-source=LICENSE .

install: pack
	gnome-extensions install --force $(BUNDLE)
