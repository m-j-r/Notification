SPOON      := Notification.spoon2
HELPER     := helper/vnode_watch
SPOONS_DIR ?= $(HOME)/.config/Hammerspoon2/Spoons

.PHONY: all helper install clean

all: helper

helper: $(HELPER)

$(HELPER): helper/vnode_watch.swift
	swiftc -O $< -o $@

install: helper
	mkdir -p $(SPOONS_DIR)
	rsync -a --delete --exclude .git --exclude .github --exclude .gitignore --exclude Makefile \
		--exclude README.md --exclude FILTERING.md --exclude helper/vnode_watch.dSYM \
		./ $(SPOONS_DIR)/$(SPOON)/

clean:
	rm -f $(HELPER)
