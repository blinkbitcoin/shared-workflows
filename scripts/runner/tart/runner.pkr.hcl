# The Tart runner image: Cirrus Labs' plain macOS image, pinned by digest, plus
# the Xcode of a .xip the user supplies, Homebrew, the toolchain, an iOS
# simulator runtime and the GitHub Actions runner. scripts/runner/tart/image-build.sh
# passes every value in as a variable, so this template pins nothing itself,
# and installs the Tart plugin at its pinned version before it builds.
#
# It lives beside the scripts, not under deploy/, so it travels to the Mac with
# the rest of scripts/runner/ (remote-setup.sh ships runner/, lib/ and setup/).

variable "base_image" {
  type = string
}

variable "vm_name" {
  type = string
}

# The directory holding runner/, lib/ and setup/: a checkout's scripts/, or the
# app-tooling package's root.
variable "scripts" {
  type = string
}

variable "xcode_xip" {
  type = string
}

variable "xcode_version" {
  type = string
}

variable "host_ssh_pubkey" {
  type = string
}

source "tart-cli" "runner" {
  vm_base_name = var.base_image
  vm_name      = var.vm_name
  cpu_count    = 4
  memory_gb    = 8
  # The base image's 50 GB does not hold Xcode, its iOS platform and a job.
  # Growing the disk needs the recovery partition gone; nobody updates this
  # machine's macOS, a new image replaces it.
  disk_size_gb       = 120
  recovery_partition = "delete"
  headless           = true
  ssh_username       = "admin"
  ssh_password       = "admin"
  ssh_timeout        = "180s"
}

build {
  sources = ["source.tart-cli.runner"]

  # A file provisioner does not create the parent directories of its destination.
  provisioner "shell" {
    inline = ["mkdir -p /tmp/provision/runner/tart /tmp/provision/lib /tmp/provision/setup"]
  }

  # The same relative layout as on the host, so vm-provision.sh finds
  # ../../lib/common.sh and setup/ios.sh finds ../lib/versions.sh.
  provisioner "file" {
    source      = "${var.scripts}/runner/tart/vm-provision.sh"
    destination = "/tmp/provision/runner/tart/vm-provision.sh"
  }

  provisioner "file" {
    source      = "${var.scripts}/lib/common.sh"
    destination = "/tmp/provision/lib/common.sh"
  }

  provisioner "file" {
    source      = "${var.scripts}/lib/versions.sh"
    destination = "/tmp/provision/lib/versions.sh"
  }

  provisioner "file" {
    source      = "${var.scripts}/setup/"
    destination = "/tmp/provision/setup/"
  }

  # Several gigabytes over ssh; vm-provision.sh deletes it once Xcode is out.
  provisioner "file" {
    source      = var.xcode_xip
    destination = "/Users/admin/Xcode.xip"
  }

  provisioner "shell" {
    environment_vars = [
      "XCODE_XIP=/Users/admin/Xcode.xip",
      "XCODE_VERSION=${var.xcode_version}",
      "IMAGE_NAME=${var.vm_name}",
      "HOST_SSH_PUBKEY=${var.host_ssh_pubkey}",
    ]
    inline = ["bash /tmp/provision/runner/tart/vm-provision.sh"]
  }
}
