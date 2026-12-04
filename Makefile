UUID = owly@yuelinxin.github.io
DATA_HOME = $(if $(XDG_DATA_HOME),$(XDG_DATA_HOME),$(HOME)/.local/share)
BUNDLE = $(UUID).shell-extension.zip

.PHONY: pack install
pack:
	gnome-extensions pack --force --extra-source=transfer.py --extra-source=owly_output.py --extra-source=desktop.py --extra-source=icons --extra-source=LICENSE .

install: pack
	gnome-extensions install --force $(BUNDLE)
	python3 "$(DATA_HOME)/gnome-shell/extensions/$(UUID)/desktop.py"
