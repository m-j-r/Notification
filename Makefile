SPOON      := Notification.spoon2
SPOONS_DIR ?= $(HOME)/.config/Hammerspoon2/Spoons

.PHONY: install

install:
	mkdir -p $(SPOONS_DIR)
	rsync -a --delete $(SPOON)/ $(SPOONS_DIR)/$(SPOON)/
