const verify = async ({ utils }) => {
  try {
    const { verifyEdgeDependencies } = await import(
      '../../../scripts/check-edge-dependencies.mjs'
    )
    verifyEdgeDependencies()
  } catch (error) {
    utils.build.failBuild('Edge dependency integrity verification failed', {
      error
    })
  }
}

// Check before both the build command and function bundling.
module.exports = { onPreBuild: verify, onBuild: verify }
