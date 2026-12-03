"""Leitura segura do arquivo lockfile local do Riot Client."""

import base64
import os
from dataclasses import dataclass, field


class RiotClientNotRunningError(RuntimeError):
    """Erro disparado quando o Riot Client não está em execução ou o lockfile é inválido."""


def get_default_lockfile_path() -> str:
    """Retorna o caminho padrão do lockfile do Riot Client no Windows."""
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    return os.path.join(local_app_data, "Riot Games", "Riot Client", "Config", "lockfile")


DEFAULT_LOCKFILE_PATH = get_default_lockfile_path()


@dataclass(frozen=True)
class LockfileInfo:
    """Metadados de conexão extraídos do lockfile local do Riot Client."""

    name: str
    pid: int
    port: int
    password: str = field(repr=False)
    protocol: str

    @property
    def base_url(self) -> str:
        """URL base local para chamadas HTTPS no Riot Client."""
        return f"{self.protocol}://127.0.0.1:{self.port}"

    @property
    def basic_auth_header(self) -> str:
        """Cabeçalho Authorization Basic para autenticar no servidor local."""
        token = base64.b64encode(f"riot:{self.password}".encode()).decode("ascii")
        return f"Basic {token}"


def read_lockfile(lockfile_path: str | None = None) -> LockfileInfo:
    """
    Lê e valida o arquivo lockfile do Riot Client (formato name:pid:port:password:protocol).
    Nunca inclui a senha ou o conteúdo bruto em mensagens de erro.
    """
    target_path = lockfile_path or get_default_lockfile_path()
    if not target_path or not os.path.isfile(target_path):
        raise RiotClientNotRunningError(
            "Riot Client não encontrado. Abra o Riot Client / Valorant e tente novamente."
        )

    try:
        with open(target_path, encoding="utf-8", errors="replace") as fh:
            raw = fh.read().strip()
    except OSError as err:
        raise RiotClientNotRunningError(
            "Não foi possível ler o lockfile do Riot Client. Verifique se o jogo está aberto."
        ) from err

    if not raw:
        raise RiotClientNotRunningError(
            "O lockfile do Riot Client está vazio. Aguarde a inicialização do cliente."
        )

    parts = raw.split(":")
    if len(parts) != 5:
        raise RiotClientNotRunningError(
            "Formato inválido no lockfile do Riot Client."
        )

    name, pid_str, port_str, password, protocol = (p.strip() for p in parts)
    if not name or not password or protocol not in ("http", "https"):
        raise RiotClientNotRunningError(
            "Dados de conexão incompletos no lockfile do Riot Client."
        )

    try:
        pid = int(pid_str)
        port = int(port_str)
    except ValueError as err:
        raise RiotClientNotRunningError(
            "PID ou porta inválidos no lockfile do Riot Client."
        ) from err

    if pid <= 0 or not (1 <= port <= 65535):
        raise RiotClientNotRunningError(
            "Porta ou PID fora do intervalo válido no lockfile do Riot Client."
        )

    return LockfileInfo(
        name=name,
        pid=pid,
        port=port,
        password=password,
        protocol=protocol,
    )
