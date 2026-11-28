"use strict";
const { build, productName } = require("./package.json");
const name = `${productName} Studio`;

module.exports = {
  ...build,
  afterSign: null,
  appId: `${build.appId}.studio`,
  directories: { ...build.directories, output: "dist-studio" },
  dmg: {
    artifactName: build.dmg.artifactName.replace("Weblab-", "Weblab-Studio-"),
    title: name,
  },
  extraMetadata: { productName: name, weblabFlavor: "studio" },
  extraResources: [
    ...build.extraResources,
    { from: ".runtime/studio", to: "studio" },
  ],
  mac: {
    ...build.mac,
    artifactName: build.mac.artifactName.replace("Weblab-", "Weblab-Studio-"),
    identity: null,
  },
  productName: name,
};
