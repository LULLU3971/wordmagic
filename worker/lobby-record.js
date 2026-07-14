export function toPublicLobbyRecord(lobby) {
  return {
    id: lobby.id,
    title: lobby.title,
    name: lobby.title,
    hostName: lobby.hostName,
    players: lobby.connectedPlayers,
    maxPlayers: lobby.capacity,
    phase: lobby.phase,
    status: lobby.phase === 'preparing' ? 'waiting' : lobby.phase,
    joinable: Boolean(lobby.joinable),
    createdAt: lobby.createdAt,
  };
}
