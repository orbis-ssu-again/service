import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

export default buildModule("GidanMilestoneEscrowV1Module", (m) => {
  const initialAdmin = m.getParameter("initialAdmin");
  const initialArbiter = m.getParameter("initialArbiter");
  const initialPauser = m.getParameter("initialPauser");
  const dojangVerifier = m.getParameter("dojangVerifier");
  const dojangAttesterId = m.getParameter("dojangAttesterId");
  const adminTransferDelay = m.getParameter(
    "adminTransferDelay",
    2n * 24n * 60n * 60n,
  );

  const escrow = m.contract("GidanMilestoneEscrowV1", [
    initialAdmin,
    initialArbiter,
    initialPauser,
    dojangVerifier,
    dojangAttesterId,
    adminTransferDelay,
  ]);

  return { escrow };
});
